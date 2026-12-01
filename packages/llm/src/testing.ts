import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BudgetStanding, NewLlmCall } from '@teach/db';
import type { NewRequestRecord, RequestRecord, RequestStore } from './batch/requests';
import type { GatewayStore, ResolvedSlot } from './store';
import type {
	BatchApi,
	BatchItemResult,
	ModelRequest,
	ModelResponse,
	ProviderAdapter,
	ProviderKind,
	StreamEvent
} from './types';

export interface MockRequest {
	method: string;
	path: string;
	headers: Record<string, string | string[] | undefined>;
	body: Record<string, unknown>;
}

export interface MockReply {
	/** The text of the model's answer. */
	text: string;
	inputTokens?: number;
	outputTokens?: number;
	/** Answers with this HTTP status and an error body instead. */
	status?: number;
	/** Splits the text into this many stream chunks. */
	chunks?: number;
}

export interface MockProvider {
	/** The base URL to configure, with the path prefix of the wire format. */
	url: string;
	requests: MockRequest[];
	/** Sets the answers of the next requests. The last one repeats. */
	reply(...replies: (MockReply | ((request: MockRequest) => MockReply))[]): void;
	/**
	 * Sets what the model list (GET .../models) answers: a body in the wire format of the kind, or
	 * a status and an optional Location for a failure or a redirect. Unset, the list answers 404.
	 */
	models(answer: unknown): void;
	/**
	 * The batches submitted to the batch endpoints, with the requests in each (as the body of the
	 * call they stand for). A batch answers after `batchPolls` polls (1 unless set).
	 */
	batches: { id: string; requests: MockRequest[]; polls: number }[];
	batchPolls(count: number): void;
	close(): Promise<void>;
}

/** The parts of a multipart/form-data body: name and text content. */
function multipartParts(raw: string, contentType: string): Map<string, string> {
	const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType);
	const parts = new Map<string, string>();
	const marker = boundary?.[1] ?? boundary?.[2];
	if (!marker) return parts;
	for (const part of raw.split(`--${marker}`)) {
		const split = part.indexOf('\r\n\r\n');
		if (split < 0) continue;
		const name = /name="([^"]+)"/.exec(part.slice(0, split))?.[1];
		if (name) parts.set(name, part.slice(split + 4).replace(/\r\n$/, ''));
	}
	return parts;
}

async function readBody(request: IncomingMessage): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const chunk of request) chunks.push(chunk as Buffer);
	return Buffer.concat(chunks).toString('utf8');
}

function split(text: string, parts: number): string[] {
	const size = Math.max(1, Math.ceil(text.length / Math.max(1, parts)));
	const out: string[] = [];
	for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
	return out.length > 0 ? out : [''];
}

/**
 * A local HTTP server that speaks the wire format of a provider kind, streaming included. It
 * checks nothing but records every request, so tests assert on the headers and the body.
 * It stands in for the real endpoint, which is not available here.
 */
export async function startMockProvider(kind: ProviderKind): Promise<MockProvider> {
	const requests: MockRequest[] = [];
	let queue: (MockReply | ((request: MockRequest) => MockReply))[] = [{ text: 'ok' }];
	const anthropic = kind === 'anthropic';
	let modelsAnswer: unknown;
	const route = anthropic ? '/v1/messages' : '/v1/chat/completions';
	const batches: MockProvider['batches'] = [];
	const files = new Map<string, string>();
	let pollsNeeded = 1;
	let origin = '';

	const nextReply = (mock: MockRequest): MockReply => {
		const next = queue.length > 1 ? queue.shift() : queue[0];
		return typeof next === 'function' ? next(mock) : (next ?? { text: '' });
	};
	const answerBody = (reply: MockReply) => {
		const input = reply.inputTokens ?? 11;
		const output = reply.outputTokens ?? 7;
		return anthropic
			? {
					id: 'msg_mock',
					type: 'message',
					role: 'assistant',
					content: [{ type: 'text', text: reply.text }],
					stop_reason: 'end_turn',
					usage: { input_tokens: input, output_tokens: output }
				}
			: {
					id: 'chatcmpl-mock',
					choices: [
						{ index: 0, message: { role: 'assistant', content: reply.text }, finish_reason: 'stop' }
					],
					usage: { prompt_tokens: input, completion_tokens: output, total_tokens: input + output }
				};
	};
	/** The result lines of a batch, in the wire format of the kind. */
	const resultLines = (batch: MockProvider['batches'][number]) =>
		batch.requests.map((inner) => {
			const reply = nextReply(inner);
			const customId = String(inner.headers['x-custom-id']);
			const failed = reply.status !== undefined && reply.status >= 400;
			if (anthropic)
				return {
					custom_id: customId,
					result: failed
						? {
								type: 'errored',
								error: { type: 'error', error: { type: 'api_error', message: 'mock' } }
							}
						: { type: 'succeeded', message: answerBody(reply) }
				};
			return {
				id: `line-${customId}`,
				custom_id: customId,
				response: failed
					? { status_code: reply.status, body: { message: 'mock' } }
					: { status_code: 200, body: answerBody(reply) },
				error: null
			};
		});
	const json = (res: import('node:http').ServerResponse, status: number, body: unknown) => {
		res.writeHead(status, { 'content-type': 'application/json' });
		res.end(JSON.stringify(body));
	};
	const jsonl = (res: import('node:http').ServerResponse, lines: unknown[]) => {
		res.writeHead(200, { 'content-type': 'application/jsonl' });
		res.end(lines.map((line) => JSON.stringify(line)).join('\n'));
	};
	/** The batch endpoints; true when the request was one of them. */
	const batchRoute = (
		req: IncomingMessage,
		res: import('node:http').ServerResponse,
		path: string,
		raw: string,
		body: Record<string, unknown>
	): boolean => {
		const asInner = (customId: string, inner: Record<string, unknown>): MockRequest => ({
			method: 'POST',
			path: route,
			headers: { ...req.headers, 'x-custom-id': customId },
			body: inner
		});
		if (anthropic) {
			if (req.method === 'POST' && path === '/v1/messages/batches') {
				const id = `msgbatch_${batches.length + 1}`;
				const list = Array.isArray(body.requests)
					? (body.requests as Record<string, unknown>[])
					: [];
				batches.push({
					id,
					polls: 0,
					requests: list.map((r) =>
						asInner(String(r.custom_id), r.params as Record<string, unknown>)
					)
				});
				json(res, 200, { id, type: 'message_batch', processing_status: 'in_progress' });
				return true;
			}
			const results = /^\/v1\/messages\/batches\/([^/]+)\/results$/.exec(path);
			if (req.method === 'GET' && results) {
				const batch = batches.find((b) => b.id === results[1]);
				if (!batch) json(res, 404, {});
				else jsonl(res, resultLines(batch));
				return true;
			}
			const state = /^\/v1\/messages\/batches\/([^/]+)$/.exec(path);
			if (req.method === 'GET' && state) {
				const batch = batches.find((b) => b.id === state[1]);
				if (!batch) {
					json(res, 404, {});
					return true;
				}
				batch.polls += 1;
				const ended = batch.polls >= pollsNeeded;
				json(res, 200, {
					id: batch.id,
					processing_status: ended ? 'ended' : 'in_progress',
					results_url: ended ? `${origin}/v1/messages/batches/${batch.id}/results` : null
				});
				return true;
			}
			return false;
		}
		if (req.method === 'POST' && path === '/v1/files') {
			const parts = multipartParts(raw, String(req.headers['content-type'] ?? ''));
			const id = `file-${files.size + 1}`;
			files.set(id, parts.get('file') ?? '');
			json(res, 200, { id, purpose: parts.get('purpose') });
			return true;
		}
		const content = /^\/v1\/files\/([^/]+)\/content$/.exec(path);
		if (req.method === 'GET' && content) {
			const file = files.get(content[1] ?? '');
			if (file === undefined) json(res, 404, {});
			else {
				res.writeHead(200, { 'content-type': 'application/jsonl' });
				res.end(file);
			}
			return true;
		}
		if (req.method === 'POST' && path === '/v1/batch/jobs') {
			const id = `job-${batches.length + 1}`;
			let lines: Record<string, unknown>[] = Array.isArray(body.requests)
				? (body.requests as Record<string, unknown>[])
				: [];
			if (Array.isArray(body.input_files))
				lines = (body.input_files as string[]).flatMap((file) =>
					(files.get(file) ?? '')
						.split('\n')
						.filter((line) => line.trim() !== '')
						.map((line) => JSON.parse(line) as Record<string, unknown>)
				);
			batches.push({
				id,
				polls: 0,
				requests: lines.map((line) =>
					asInner(String(line.custom_id), line.body as Record<string, unknown>)
				)
			});
			json(res, 200, { id, status: 'QUEUED', model: body.model, endpoint: body.endpoint });
			return true;
		}
		const job = /^\/v1\/batch\/jobs\/([^/]+)$/.exec(path);
		if (req.method === 'GET' && job) {
			const batch = batches.find((b) => b.id === job[1]);
			if (!batch) {
				json(res, 404, {});
				return true;
			}
			batch.polls += 1;
			if (batch.polls < pollsNeeded) {
				json(res, 200, { id: batch.id, status: 'RUNNING' });
				return true;
			}
			const out = resultLines(batch);
			// Inline answers for a small batch, an output file for one that came as a file.
			if (batch.requests.length <= 2)
				json(res, 200, { id: batch.id, status: 'SUCCESS', outputs: out });
			else {
				const fileId = `file-${files.size + 1}`;
				files.set(fileId, out.map((line) => JSON.stringify(line)).join('\n'));
				json(res, 200, { id: batch.id, status: 'SUCCESS', output_file: fileId, error_file: null });
			}
			return true;
		}
		return false;
	};

	const server: Server = createServer((req, res) => {
		void (async () => {
			const raw = await readBody(req);
			const multipart = String(req.headers['content-type'] ?? '').startsWith('multipart/');
			const body = raw && !multipart ? (JSON.parse(raw) as Record<string, unknown>) : {};
			const mock: MockRequest = {
				method: req.method ?? '',
				path: req.url ?? '',
				headers: req.headers,
				body
			};
			requests.push(mock);
			const pathOnly = (req.url ?? '').split('?')[0] ?? '';
			if (batchRoute(req, res, pathOnly, raw, body)) return;
			if (req.method === 'GET' && pathOnly.endsWith('/models')) {
				const answer = modelsAnswer as
					{ status?: number; location?: string; body?: unknown; __mock?: true } | undefined;
				if (answer === undefined) res.writeHead(404).end('{}');
				else if (answer.__mock === true && answer.status && answer.status >= 300) {
					res.writeHead(answer.status, {
						'content-type': 'application/json',
						...(answer.location ? { location: answer.location } : {})
					});
					res.end(JSON.stringify(answer.body ?? {}));
				} else {
					res.writeHead(200, { 'content-type': 'application/json' });
					res.end(JSON.stringify(answer));
				}
				return;
			}
			if (req.method !== 'POST' || !pathOnly.endsWith(route)) {
				res.writeHead(404).end('{}');
				return;
			}
			const next = queue.length > 1 ? queue.shift() : queue[0];
			const reply = typeof next === 'function' ? next(mock) : (next ?? { text: '' });
			const input = reply.inputTokens ?? 11;
			const output = reply.outputTokens ?? 7;
			if (reply.status && reply.status >= 400) {
				// Echoes a key-like string, as some providers do, to prove that it never surfaces.
				res.writeHead(reply.status, { 'content-type': 'application/json' });
				res.end(
					JSON.stringify({
						error: {
							message: `Incorrect API key provided: ${String(req.headers.authorization ?? req.headers['x-api-key'])}`
						}
					})
				);
				return;
			}
			if (body.stream === true) {
				res.writeHead(200, { 'content-type': 'text/event-stream' });
				const pieces = split(reply.text, reply.chunks ?? 3);
				if (anthropic) {
					const send = (event: string, data: unknown) =>
						res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
					send('message_start', {
						type: 'message_start',
						message: { usage: { input_tokens: input, output_tokens: 1 } }
					});
					send('ping', { type: 'ping' });
					for (const piece of pieces) {
						send('content_block_delta', {
							type: 'content_block_delta',
							index: 0,
							delta: { type: 'text_delta', text: piece }
						});
					}
					send('message_delta', {
						type: 'message_delta',
						delta: { stop_reason: 'end_turn' },
						usage: { output_tokens: output }
					});
					send('message_stop', { type: 'message_stop' });
				} else {
					const send = (data: unknown) => res.write(`data: ${JSON.stringify(data)}\n\n`);
					for (const piece of pieces)
						send({ choices: [{ index: 0, delta: { content: piece }, finish_reason: null }] });
					send({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
					// OpenAI sends usage in an extra chunk with no choices when asked; Mistral does it by default.
					send({ choices: [], usage: { prompt_tokens: input, completion_tokens: output } });
					res.write('data: [DONE]\n\n');
				}
				res.end();
				return;
			}
			res.writeHead(200, { 'content-type': 'application/json' });
			res.end(
				JSON.stringify(
					anthropic
						? {
								id: 'msg_mock',
								type: 'message',
								role: 'assistant',
								content: [{ type: 'text', text: reply.text }],
								stop_reason: 'end_turn',
								usage: { input_tokens: input, output_tokens: output }
							}
						: {
								id: 'chatcmpl-mock',
								choices: [
									{
										index: 0,
										message: { role: 'assistant', content: reply.text },
										finish_reason: 'stop'
									}
								],
								usage: {
									prompt_tokens: input,
									completion_tokens: output,
									total_tokens: input + output
								}
							}
				)
			);
		})().catch(() => {
			res.writeHead(500).end();
		});
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const { port } = server.address() as AddressInfo;
	origin = `http://127.0.0.1:${port}`;
	return {
		url: anthropic ? `http://127.0.0.1:${port}` : `http://127.0.0.1:${port}/v1`,
		requests,
		batches,
		batchPolls: (count) => {
			pollsNeeded = Math.max(1, count);
		},
		reply: (...replies) => {
			queue = replies.length > 0 ? replies : [{ text: '' }];
		},
		models: (answer) => {
			const failure = answer as { status?: number } | null;
			modelsAnswer = typeof failure?.status === 'number' ? { ...failure, __mock: true } : answer;
		},
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections();
				server.close(() => resolve());
			})
	};
}

/** A provider that answers from a script, for tests of the gateway that need no wire format. */
export function stubProvider(
	script: (request: ModelRequest, call: number) => ModelResponse | Error,
	kind: ProviderKind = 'mistral'
): ProviderAdapter & { requests: ModelRequest[] } {
	const requests: ModelRequest[] = [];
	return {
		kind,
		requests,
		complete(request) {
			requests.push(structuredClone(request));
			const result = script(request, requests.length);
			return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
		},
		// eslint-disable-next-line @typescript-eslint/require-await
		async *stream(request): AsyncGenerator<StreamEvent> {
			requests.push(structuredClone(request));
			const result = script(request, requests.length);
			if (result instanceof Error) throw result;
			yield { type: 'text', delta: result.text };
			yield { type: 'done', usage: result.usage, finishReason: result.finishReason };
		}
	};
}

/** A store in memory. `standings` are computed from the logged rows, like the database does. */
export function memoryStore(
	options: {
		slots?: Partial<Record<string, Partial<ResolvedSlot>>>;
		budgets?: { scope: BudgetStanding['scope']; scopeId: string | null; limitMicroUsd: number }[];
	} = {}
): GatewayStore & { calls: NewLlmCall[] } {
	const calls: NewLlmCall[] = [];
	return {
		calls,
		resolveSlot(role) {
			const slot = options.slots?.[role];
			return Promise.resolve(
				slot && {
					role,
					kind: 'mistral',
					baseUrl: 'http://127.0.0.1:1/v1',
					model: 'stub-model',
					params: { schema_version: 1 },
					apiKey: 'sk-test-secret-0123456789',
					...slot
				}
			);
		},
		standings(subject) {
			return Promise.resolve(
				(options.budgets ?? [])
					.filter(
						(budget) =>
							budget.scope === 'instance' ||
							(budget.scope === 'user' && budget.scopeId === subject.userId) ||
							(budget.scope === 'course' && budget.scopeId === subject.courseId)
					)
					.map((budget) => ({
						...budget,
						spentMicroUsd: calls
							.filter(
								(call) =>
									budget.scope === 'instance' ||
									(budget.scope === 'user'
										? call.userId === budget.scopeId
										: call.courseId === budget.scopeId)
							)
							.reduce((sum, call) => sum + call.costMicroUsd, 0)
					}))
			);
		},
		record(call) {
			calls.push(call);
			return Promise.resolve(`call-${calls.length}`);
		}
	};
}

/** A small recorded excerpt of https://models.dev/api.json (Mistral, Anthropic, OpenRouter), 2026-11-30. */
export { default as modelsDevExcerpt } from './discovery/fixtures/models-dev-excerpt.json';

/** A request store in memory, like the `llm_request` table. */
export function memoryRequestStore(): RequestStore & {
	rows: Map<string, NewRequestRecord & { charged: boolean }>;
} {
	const rows = new Map<string, NewRequestRecord & { charged: boolean }>();
	const view = (row: NewRequestRecord): RequestRecord => ({
		hash: row.hash,
		mode: row.mode,
		status: row.status,
		batchId: row.batchId,
		response: row.response && structuredClone(row.response),
		errorCode: row.errorCode
	});
	return {
		rows,
		find: (hash) => {
			const row = rows.get(hash);
			return Promise.resolve(row && view(row));
		},
		record: (list) => {
			for (const row of list) rows.set(row.hash, { ...row });
			return Promise.resolve();
		},
		settle: (batchId, outcomes) => {
			for (const outcome of outcomes) {
				const row = rows.get(outcome.hash);
				if (!row || row.batchId !== batchId || row.status !== 'pending') continue;
				if (outcome.response) Object.assign(row, { status: 'done', response: outcome.response });
				else Object.assign(row, { status: 'failed', errorCode: outcome.errorCode ?? 'failed' });
			}
			return Promise.resolve();
		},
		charge: (hash) => {
			const row = rows.get(hash);
			if (!row || row.charged) return Promise.resolve(false);
			row.charged = true;
			return Promise.resolve(true);
		}
	};
}

/**
 * A batch endpoint in memory over an adapter: a submitted batch is pending for `polls` checks,
 * then each request is answered by the adapter's `complete`. For tests of the pipeline that run
 * their calls through batches without a server.
 */
export function stubBatchApi(
	adapter: Pick<ProviderAdapter, 'complete'>,
	options: { polls?: number } = {}
): BatchApi & { submitted: { id: string; customIds: string[] }[] } {
	const batches = new Map<
		string,
		{ items: { customId: string; request: ModelRequest }[]; polls: number }
	>();
	const submitted: { id: string; customIds: string[] }[] = [];
	return {
		submitted,
		submit(items) {
			const id = `stub-batch-${submitted.length + 1}`;
			batches.set(id, { items: structuredClone(items), polls: 0 });
			submitted.push({ id, customIds: items.map((item) => item.customId) });
			return Promise.resolve(id);
		},
		async check(batchId) {
			const batch = batches.get(batchId);
			if (!batch) return { state: 'ended', results: [] };
			batch.polls += 1;
			if (batch.polls < (options.polls ?? 1)) return { state: 'pending' };
			const results: BatchItemResult[] = await Promise.all(
				batch.items.map(async (item): Promise<BatchItemResult> => {
					try {
						return {
							customId: item.customId,
							ok: true,
							response: await adapter.complete(item.request)
						};
					} catch {
						return { customId: item.customId, ok: false, code: 'server_error' };
					}
				})
			);
			return { state: 'ended', results };
		}
	};
}
