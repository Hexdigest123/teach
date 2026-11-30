import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BudgetStanding, NewLlmCall } from '@teach/db';
import type { GatewayStore, ResolvedSlot } from './store';
import type {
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
	close(): Promise<void>;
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

	const server: Server = createServer((req, res) => {
		void (async () => {
			const raw = await readBody(req);
			const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
			const mock: MockRequest = {
				method: req.method ?? '',
				path: req.url ?? '',
				headers: req.headers,
				body
			};
			requests.push(mock);
			const pathOnly = (req.url ?? '').split('?')[0] ?? '';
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
	return {
		url: anthropic ? `http://127.0.0.1:${port}` : `http://127.0.0.1:${port}/v1`,
		requests,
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
	kind: ProviderKind = 'openai_compatible'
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
					providerId: '0197a0a0-0000-7000-8000-00000000000a',
					providerLabel: 'stub',
					kind: 'openai_compatible',
					baseUrl: 'http://127.0.0.1:1/v1',
					enabled: true,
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
