import type { BudgetScope, BudgetStanding, NewLlmCall } from '@teach/db';
import { z } from 'zod';
import { createAdapter, type FetchLike } from './adapters';
import { requestHash, type BackgroundMode, type RequestStore } from './batch/requests';
import {
	BatchTransport,
	BatchWaitInterrupted,
	type BatchTransportOptions
} from './batch/transport';
import { batchPrice, costMicroUsd, priceFor, type Price } from './pricing';
import type { CallSubject, GatewayStore, ResolvedSlot } from './store';
import {
	ProviderError,
	reasoningEfforts,
	type FinishReason,
	type Message,
	type ModelRequest,
	type ModelResponse,
	type ModelRole,
	type ProviderAdapter,
	type ProviderKind,
	type Usage
} from './types';

/** Repair rounds after the first answer: the model sees what was wrong at most twice. */
export const MAX_REPAIR_ROUNDS = 2;

/** The highest output limit a slot can set, and the ceiling when a cut-off reply is retried. */
const MAX_OUTPUT_TOKENS = 200_000;

/** What the gateway needs to know of a prompt. `@teach/prompts` has this shape. */
export interface PromptLike {
	id: string;
	version: number;
	system?: string;
	output?: z.ZodType;
}

export interface CallContext extends CallSubject {
	jobRunId?: string | null;
	/** The thing the call is for, such as `template` and its id. */
	entityKind?: string | null;
	entityId?: string | null;
}

export interface CallArgs {
	role: ModelRole;
	prompt: PromptLike;
	/** Overrides `prompt.system`. */
	system?: string;
	messages: Message[];
	context?: CallContext;
	signal?: AbortSignal;
	maxTokens?: number;
}

export interface ObjectArgs<T> extends CallArgs {
	/** Overrides `prompt.output`. */
	schema?: z.ZodType<T>;
	/** At most MAX_REPAIR_ROUNDS; fewer is allowed. */
	maxRepairRounds?: number;
}

export interface CallMeta {
	/** The id of the `llm_call` row, when it could be written. */
	callId: string | undefined;
	role: ModelRole;
	provider: ProviderKind;
	model: string;
	usage: Usage;
	costMicroUsd: number;
	/** False when neither the slot nor the price table knows the model; the cost is then 0. */
	priced: boolean;
	latencyMs: number;
	repairRounds: number;
	/** True when a request of the call went through a provider's batch endpoint. */
	batch: boolean;
}

export type Failure =
	| {
			reason: 'budget_reached';
			scope: BudgetScope;
			scopeId: string | null;
			limitMicroUsd: number;
			spentMicroUsd: number;
	  }
	| { reason: 'invalid_output'; issues: string[] }
	| { reason: 'provider_error'; code: string; status: number | undefined; message: string }
	| {
			reason: 'slot_unconfigured' | 'slot_misconfigured' | 'aborted';
			message: string;
	  };

export type FailureReason = Failure['reason'];

export type Outcome<Value> =
	({ ok: true } & Value & CallMeta) | ({ ok: false } & Failure & Partial<CallMeta>);

export interface EmbedArgs {
	prompt: { id: string; version: number };
	texts: string[];
	context?: CallContext;
	signal?: AbortSignal;
}

export type EmbedResult = Outcome<{ vectors: number[][] }>;

export type ObjectResult<T> = Outcome<{ value: T }>;
export type TextResult = Outcome<{ text: string; finishReason: FinishReason }>;

export type StreamResult =
	| { ok: false; failure: Failure }
	| {
			ok: true;
			/** Text as it arrives. Throws a ProviderError when the provider fails midway. */
			text: AsyncGenerator<string>;
			/**
			 * Resolves once the call is logged, whatever happened. It never rejects. The call is logged
			 * when `text` ends, throws or is closed with `return()`; a stream that is never read is not
			 * logged.
			 */
			finished: Promise<{ status: 'ok' | 'error'; meta: CallMeta }>;
	  };

const slotParamsSchema = z.object({
	schema_version: z.number().int().optional(),
	temperature: z.number().min(0).max(2).optional(),
	maxTokens: z.number().int().min(1).max(MAX_OUTPUT_TOKENS).optional(),
	reasoningEffort: z.enum(reasoningEfforts).optional(),
	price: z.object({ inputPerMTok: z.number().min(0), outputPerMTok: z.number().min(0) }).optional(),
	anthropicVersion: z.string().min(1).optional()
});
export type SlotParams = z.infer<typeof slotParamsSchema>;

export interface GatewayOptions {
	store: GatewayStore;
	fetch?: FetchLike;
	now?: () => Date;
	timeoutMs?: number;
	defaultMaxTokens?: number;
	/** Replaces the wire adapters, for tests with a stub provider. */
	adapterFor?: (slot: ResolvedSlot) => ProviderAdapter;
	/** A call log that cannot be written must not lose a paid answer; it is reported here. */
	onLogError?: (error: unknown) => void;
	/**
	 * Makes every `generateObject` and `generateText` call of this gateway a background call:
	 * its requests are remembered by their hash, so that an identical request is answered from
	 * the store, and in `batch` mode they go through the provider's batch endpoint at half the
	 * price, where the provider has one. Streams and embeddings stay live.
	 */
	background?: BackgroundOptions;
}

export interface BackgroundOptions {
	mode: BackgroundMode;
	requests: RequestStore;
	/** The collection window, the batch size and the polling of the batch transport. */
	transport?: Omit<BatchTransportOptions, 'store'>;
	/** Live background requests at once, so that a stage that asks for 300 pages does not flood the provider. */
	liveConcurrency?: number;
	/** The waits before each new try of a live background request refused with 429; tests shorten them. */
	rateLimitBackoffMs?: readonly number[];
}

/** What one request of a call cost: what it used, and whether it went through a batch. */
interface Answered {
	response: ModelResponse;
	/** Usage to charge to this call; zero when an earlier call paid for the stored answer. */
	charged: Usage;
	batch: boolean;
}

/**
 * A worker runs a dozen or more factory jobs at once, each waiting on its calls: with 8, the
 * calls queued here for minutes and the factory made about 350 calls an hour.
 */
const DEFAULT_LIVE_CONCURRENCY = 32;

/** The waits before a live background request refused with 429 is sent again; then it fails. */
const RATE_LIMIT_BACKOFF_MS = [5_000, 15_000, 45_000];

/** Resolves after `ms`, or at once when the signal aborts. */
function pause(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal?.aborted) return resolve();
		const done = () => {
			clearTimeout(timer);
			signal?.removeEventListener('abort', done);
			resolve();
		};
		const timer = setTimeout(done, ms);
		signal?.addEventListener('abort', done, { once: true });
	});
}

/** How long background calls go live after a provider refused a batch, before batch is tried again. */
const BATCH_DENIAL_MS = 60 * 60_000;

/** A batch the account may not send: payment required (Mistral without billing) or forbidden. */
function isBatchDenial(error: unknown): boolean {
	return error instanceof ProviderError && (error.status === 402 || error.status === 403);
}

/** A counting semaphore: at most `limit` tasks at once, the others wait their turn. */
function limiter(limit: number) {
	let active = 0;
	const queue: (() => void)[] = [];
	return async <T>(task: () => Promise<T>): Promise<T> => {
		if (active >= limit) await new Promise<void>((resolve) => queue.push(resolve));
		active += 1;
		try {
			return await task();
		} finally {
			active -= 1;
			queue.shift()?.();
		}
	};
}

interface Prepared {
	slot: ResolvedSlot;
	params: SlotParams;
	adapter: ProviderAdapter;
	price: Price | undefined;
	maxTokens: number;
	/** What the call holds of the budgets while it runs; undefined for one that reserves nothing. */
	reservation: Reservation | undefined;
}

/**
 * What a running call is expected to cost, counted against the budgets until its real cost is
 * logged. Background stages ask many calls at once, and a batch answers late: without this,
 * every one of them would pass the budget check before the first one's cost is known.
 */
interface Reservation {
	subject: CallSubject;
	microUsd: number;
}

/** About what an image costs in input tokens; the base64 text is far longer than that. */
const IMAGE_TOKENS = 1_500;

/** Input tokens of a call, guessed from the length of its text (about four characters each). */
function estimateInputTokens(args: CallArgs): number {
	let characters = (args.system ?? args.prompt.system ?? '').length;
	let images = 0;
	for (const message of args.messages) {
		if (typeof message.content === 'string') characters += message.content.length;
		else
			for (const part of message.content)
				if (part.type === 'text') characters += part.text.length;
				else images += 1;
	}
	return Math.ceil(characters / 4) + images * IMAGE_TOKENS;
}

/**
 * The output limit of a call whose slot sets none. A reasoning model spends part of it on
 * thinking before the answer, so 4096 cut off the JSON of a dense page.
 */
const DEFAULT_MAX_TOKENS = 16_384;

function schemaName(id: string): string {
	return id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
}

function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
	const json = z.toJSONSchema(schema, { io: 'output' }) as Record<string, unknown>;
	delete json.$schema;
	return json;
}

/** Models sometimes wrap JSON in a code fence even when told not to. */
function stripFence(text: string): string {
	const match = /^\s*```(?:json)?\s*\n([\s\S]*?)\n\s*```\s*$/.exec(text);
	return (match?.[1] ?? text).trim();
}

function describeIssues(error: z.ZodError): string[] {
	return error.issues
		.slice(0, 10)
		.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`);
}

function repairMessage(issues: string[]): string {
	return [
		'Your reply did not match the required JSON format. Problems:',
		...issues.map((issue) => `- ${issue}`),
		'Reply again with only the corrected JSON object.'
	].join('\n');
}

function addUsage(a: Usage, b: Usage): Usage {
	return {
		inputTokens: a.inputTokens + b.inputTokens,
		outputTokens: a.outputTokens + b.outputTokens
	};
}

/** Removes the key from a message, in case a lower layer repeated it. */
function redact(text: string, secret: string): string {
	return secret.length >= 8 ? text.split(secret).join('[key]') : text;
}

export class Gateway {
	readonly #store: GatewayStore;
	readonly #options: GatewayOptions;
	readonly #transport: BatchTransport | undefined;
	readonly #live: <T>(task: () => Promise<T>) => Promise<T>;
	readonly #reservations = new Set<Reservation>();
	/** Until when each provider's background calls go live because it refused a batch. */
	readonly #denials = new Map<ProviderKind, number>();

	constructor(options: GatewayOptions) {
		this.#store = options.store;
		this.#options = options;
		const background = options.background;
		this.#transport =
			background?.mode === 'batch'
				? new BatchTransport({ ...background.transport, store: background.requests })
				: undefined;
		this.#live = limiter(background?.liveConcurrency ?? DEFAULT_LIVE_CONCURRENCY);
	}

	/** Whether the provider refused a batch recently, so that its background calls go live. */
	#batchDenied(provider: ProviderKind): boolean {
		const until = this.#denials.get(provider);
		return until !== undefined && until > Date.now();
	}

	/** The delivery of the background calls of this gateway, or undefined for a live gateway. */
	get backgroundMode(): BackgroundMode | undefined {
		return this.#options.background?.mode;
	}

	/**
	 * Lets every call that waits on a batch go with `BatchWaitInterrupted`, for a worker that
	 * stops. The batches go on; the jobs that run again find their answers in the store.
	 */
	interrupt(): void {
		this.#transport?.interrupt();
	}

	/** One request: live, from the store, or through a batch. */
	async #answer(args: CallArgs, prepared: Prepared, request: ModelRequest): Promise<Answered> {
		const background = this.#options.background;
		if (!background) {
			const response = await prepared.adapter.complete(request, args.signal);
			return { response, charged: response.usage, batch: false };
		}
		const store = background.requests;
		const hash = requestHash(prepared.slot.kind, request);
		const existing = await store.find(hash);
		const reuse = async (response: ModelResponse, batch: boolean): Promise<Answered> => ({
			response,
			charged: (await store.charge(hash)) ? response.usage : { inputTokens: 0, outputTokens: 0 },
			batch
		});
		if (existing?.status === 'done' && existing.response)
			return reuse(existing.response, existing.mode === 'batch');
		const api = prepared.adapter.batch;
		if (this.#transport && api && !this.#batchDenied(prepared.slot.kind)) {
			try {
				const response = await this.#transport.complete({
					api,
					group: `${prepared.slot.kind}|${request.model}`,
					hash,
					provider: prepared.slot.kind,
					promptId: args.prompt.id,
					request,
					existing,
					signal: args.signal
				});
				return reuse(response, true);
			} catch (error) {
				if (!isBatchDenial(error)) throw error;
				// The account may not batch (Mistral answers 402 until billing is on): the call goes
				// live at full price, and so do the next ones for a while before batch is tried again.
				this.#denials.set(prepared.slot.kind, Date.now() + BATCH_DENIAL_MS);
				background.transport?.onError?.('batch_denied_live_fallback', error);
			}
		}
		const response = await this.#completeLive(prepared, request, args.signal);
		try {
			await store.record([
				{
					hash,
					mode: 'live',
					status: 'done',
					batchId: null,
					response,
					errorCode: null,
					provider: prepared.slot.kind,
					model: request.model,
					promptId: args.prompt.id,
					charged: true
				}
			]);
		} catch (error) {
			// The answer is paid and used; only a retry would have to ask again.
			this.#options.onLogError?.(error);
		}
		return { response, charged: response.usage, batch: false };
	}

	/**
	 * A live background request, in its turn among the others. One that the provider refuses with
	 * 429 waits outside the queue and is sent again, so that a busy provider does not cost the job
	 * one of its attempts.
	 */
	async #completeLive(
		prepared: Prepared,
		request: ModelRequest,
		signal?: AbortSignal
	): Promise<ModelResponse> {
		const backoff = this.#options.background?.rateLimitBackoffMs ?? RATE_LIMIT_BACKOFF_MS;
		for (let attempt = 0; ; attempt += 1) {
			try {
				return await this.#live(() => prepared.adapter.complete(request, signal));
			} catch (error) {
				const wait = backoff[attempt];
				const limited = error instanceof ProviderError && error.code === 'rate_limited';
				if (!limited || wait === undefined || signal?.aborted) throw error;
				await pause(wait, signal);
			}
		}
	}

	#cost(prepared: Prepared, live: Usage, batched: Usage): number {
		return (
			costMicroUsd(live, prepared.price) +
			costMicroUsd(batched, prepared.price && batchPrice(prepared.price))
		);
	}

	#now(): Date {
		return this.#options.now?.() ?? new Date();
	}

	/**
	 * Resolves the slot, builds the adapter and checks the budget. With `reserve`, the call's
	 * expected cost is held against the budgets until the call ends.
	 */
	async #prepare(
		args: CallArgs,
		reserve = false
	): Promise<
		{ ok: true; prepared: Prepared } | { ok: false; failure: Failure; slot?: ResolvedSlot }
	> {
		const slot = await this.#store.resolveSlot(args.role);
		if (!slot) {
			return {
				ok: false,
				failure: { reason: 'slot_unconfigured', message: `No model is set for ${args.role}` }
			};
		}
		const parsed = slotParamsSchema.safeParse(slot.params);
		if (!parsed.success) {
			return {
				ok: false,
				slot,
				failure: { reason: 'slot_misconfigured', message: 'The parameters of the slot are invalid' }
			};
		}
		let adapter: ProviderAdapter;
		try {
			adapter =
				this.#options.adapterFor?.(slot) ??
				createAdapter({
					kind: slot.kind,
					baseUrl: slot.baseUrl,
					apiKey: slot.apiKey,
					fetch: this.#options.fetch,
					timeoutMs: this.#options.timeoutMs
				});
		} catch {
			return {
				ok: false,
				slot,
				failure: {
					reason: 'slot_misconfigured',
					message: 'The provider cannot be reached as configured'
				}
			};
		}
		const params = parsed.data;
		const price = priceFor(slot.kind, slot.model, params.price);
		const batched = this.#transport !== undefined && adapter.batch !== undefined;
		const reservation: Reservation | undefined = reserve
			? {
					subject: args.context ?? {},
					microUsd: costMicroUsd(
						{ inputTokens: estimateInputTokens(args), outputTokens: 0 },
						price && batched ? batchPrice(price) : price
					)
				}
			: undefined;
		const blocked = await this.#budgetFailure(args.context ?? {}, 0, reservation);
		if (blocked) return { ok: false, slot, failure: blocked };
		return {
			ok: true,
			prepared: {
				slot,
				params,
				adapter,
				price,
				reservation,
				maxTokens:
					args.maxTokens ?? params.maxTokens ?? this.#options.defaultMaxTokens ?? DEFAULT_MAX_TOKENS
			}
		};
	}

	/** What the running calls other than `own` hold of one budget. */
	#held(standing: BudgetStanding, own: Reservation | undefined): number {
		let sum = 0;
		for (const reservation of this.#reservations) {
			if (reservation === own) continue;
			const { subject } = reservation;
			if (
				standing.scope === 'instance' ||
				(standing.scope === 'user' && subject.userId === standing.scopeId) ||
				(standing.scope === 'course' && subject.courseId === standing.scopeId)
			)
				sum += reservation.microUsd;
		}
		return sum;
	}

	/**
	 * The budget a call would pass, counting what the call has cost so far (`pendingMicroUsd`)
	 * and what the other running calls hold. A new reservation is taken in the same step as the
	 * check, with no wait in between, so calls that start together see each other's.
	 */
	async #budgetFailure(
		subject: CallSubject,
		pendingMicroUsd = 0,
		reservation?: Reservation
	): Promise<Failure | undefined> {
		const standings: BudgetStanding[] = await this.#store.standings(subject, this.#now());
		const reached = standings.find(
			(standing) =>
				standing.spentMicroUsd + pendingMicroUsd + this.#held(standing, reservation) >=
				standing.limitMicroUsd
		);
		if (!reached && reservation) this.#reservations.add(reservation);
		return (
			reached && {
				reason: 'budget_reached',
				...reached,
				spentMicroUsd: reached.spentMicroUsd + pendingMicroUsd
			}
		);
	}

	async #log(
		args: CallArgs,
		slot: ResolvedSlot,
		fields: Pick<NewLlmCall, 'status' | 'errorCode'> & {
			usage: Usage;
			cost: number;
			latencyMs: number;
			repairRounds: number;
			batch?: boolean;
		}
	): Promise<string | undefined> {
		const context = args.context ?? {};
		try {
			return await this.#store.record({
				role: args.role,
				provider: slot.kind,
				model: slot.model,
				promptId: args.prompt.id,
				promptVersion: args.prompt.version,
				inputTokens: fields.usage.inputTokens,
				outputTokens: fields.usage.outputTokens,
				costMicroUsd: fields.cost,
				latencyMs: fields.latencyMs,
				repairRounds: fields.repairRounds,
				status: fields.status,
				errorCode: fields.errorCode ?? null,
				batch: fields.batch ?? false,
				userId: context.userId ?? null,
				courseId: context.courseId ?? null,
				jobRunId: context.jobRunId ?? null,
				entityKind: context.entityKind ?? null,
				entityId: context.entityId ?? null
			});
		} catch (error) {
			this.#options.onLogError?.(error);
			return undefined;
		}
	}

	#request(
		args: CallArgs,
		prepared: Prepared,
		messages: Message[],
		schema?: z.ZodType,
		maxTokens = prepared.maxTokens
	): ModelRequest {
		const request: ModelRequest = {
			model: prepared.slot.model,
			system: args.system ?? args.prompt.system,
			messages,
			maxTokens,
			temperature: prepared.params.temperature,
			reasoningEffort: prepared.params.reasoningEffort,
			extra: { anthropicVersion: prepared.params.anthropicVersion }
		};
		if (schema) {
			request.jsonSchema = { name: schemaName(args.prompt.id), schema: toJsonSchema(schema) };
		}
		return request;
	}

	#meta(
		prepared: Prepared,
		args: CallArgs,
		fields: {
			callId: string | undefined;
			usage: Usage;
			cost: number;
			latencyMs: number;
			repairRounds: number;
			batch?: boolean;
		}
	): CallMeta {
		return {
			callId: fields.callId,
			role: args.role,
			provider: prepared.slot.kind,
			model: prepared.slot.model,
			usage: fields.usage,
			costMicroUsd: fields.cost,
			priced: prepared.price !== undefined,
			latencyMs: fields.latencyMs,
			repairRounds: fields.repairRounds,
			batch: fields.batch ?? false
		};
	}

	/** A budget that blocks the call is a row of its own, with no cost. */
	async #logBlocked(
		args: CallArgs,
		slot: ResolvedSlot | undefined,
		failure: Failure
	): Promise<void> {
		if (!slot || failure.reason !== 'budget_reached') return;
		await this.#log(args, slot, {
			status: 'budget_reached',
			errorCode: `budget_${failure.scope}`,
			usage: { inputTokens: 0, outputTokens: 0 },
			cost: 0,
			latencyMs: 0,
			repairRounds: 0
		});
	}

	/**
	 * Embeddings through the `embed` slot, one `llm_call` row for the whole batch. Anthropic has
	 * no embeddings call: a slot on such a provider is `slot_misconfigured`. The caller keeps the
	 * batch small enough for the provider (the ingest package sends at most 64 texts).
	 */
	async embed(args: EmbedArgs): Promise<EmbedResult> {
		const callArgs: CallArgs = {
			role: 'embed',
			prompt: { id: args.prompt.id, version: args.prompt.version },
			messages: [],
			context: args.context,
			signal: args.signal
		};
		const gate = await this.#prepare(callArgs);
		if (!gate.ok) {
			await this.#logBlocked(callArgs, gate.slot, gate.failure);
			return { ok: false, ...gate.failure };
		}
		const prepared = gate.prepared;
		if (!prepared.adapter.embed) {
			return {
				ok: false,
				reason: 'slot_misconfigured',
				message: 'This provider has no embeddings call'
			};
		}
		const started = performance.now();
		const record = async (
			status: 'ok' | 'error',
			usage: Usage,
			errorCode?: string
		): Promise<CallMeta> => {
			const latencyMs = Math.round(performance.now() - started);
			const cost = costMicroUsd(usage, prepared.price);
			const callId = await this.#log(callArgs, prepared.slot, {
				status,
				errorCode,
				usage,
				cost,
				latencyMs,
				repairRounds: 0
			});
			return this.#meta(prepared, callArgs, { callId, usage, cost, latencyMs, repairRounds: 0 });
		};
		try {
			const response = await prepared.adapter.embed(
				{ model: prepared.slot.model, input: args.texts },
				args.signal
			);
			const meta = await record('ok', response.usage);
			return { ok: true, vectors: response.embeddings, ...meta };
		} catch (error) {
			const code =
				error instanceof ProviderError
					? error.code
					: ((error as Error | undefined)?.name ?? 'error');
			const meta = await record('error', { inputTokens: 0, outputTokens: 0 }, code);
			return {
				ok: false,
				reason: 'provider_error',
				code,
				status: error instanceof ProviderError ? error.status : undefined,
				message: error instanceof ProviderError ? error.message : 'The embeddings call failed',
				...meta
			};
		}
	}

	/**
	 * One call that must return an object of the schema. A reply that is not valid JSON or does
	 * not fit the schema goes back to the model with the problems, at most twice; then the
	 * result is a typed `invalid_output` failure. Nothing here throws for a provider, a slot or
	 * a budget: they are results.
	 */
	async generateObject<T>(args: ObjectArgs<T>): Promise<ObjectResult<T>> {
		const schema = (args.schema ?? args.prompt.output) as z.ZodType<T> | undefined;
		if (!schema) throw new Error(`Prompt ${args.prompt.id} has no output schema`);
		const maxRepairs = Math.min(
			MAX_REPAIR_ROUNDS,
			Math.max(0, args.maxRepairRounds ?? MAX_REPAIR_ROUNDS)
		);

		const gate = await this.#prepare(args, true);
		if (!gate.ok) {
			await this.#logBlocked(args, gate.slot, gate.failure);
			return { ok: false, ...gate.failure };
		}
		const prepared = gate.prepared;
		try {
			const started = performance.now();
			const live: Usage = { inputTokens: 0, outputTokens: 0 };
			const batched: Usage = { inputTokens: 0, outputTokens: 0 };
			let batch = false;
			const messages = [...args.messages];
			let maxTokens = prepared.maxTokens;
			let issues: string[] = [];

			const finish = async (
				status: 'ok' | 'error' | 'invalid_output' | 'budget_reached',
				repairRounds: number,
				errorCode?: string
			) => {
				const latencyMs = Math.round(performance.now() - started);
				const usage = addUsage(live, batched);
				const cost = this.#cost(prepared, live, batched);
				const callId = await this.#log(args, prepared.slot, {
					status,
					errorCode,
					usage,
					cost,
					latencyMs,
					repairRounds,
					batch
				});
				return this.#meta(prepared, args, { callId, usage, cost, latencyMs, repairRounds, batch });
			};

			for (let round = 0; round <= maxRepairs; round += 1) {
				if (args.signal?.aborted) {
					return {
						ok: false,
						reason: 'aborted',
						message: 'The call was cancelled',
						...(await finish('error', round, 'aborted'))
					};
				}
				if (round > 0) {
					const blocked = await this.#budgetFailure(
						args.context ?? {},
						this.#cost(prepared, live, batched),
						prepared.reservation
					);
					if (blocked && blocked.reason === 'budget_reached') {
						return {
							ok: false,
							...blocked,
							...(await finish('budget_reached', round - 1, `budget_${blocked.scope}`))
						};
					}
				}

				let text: string;
				let finishReason: FinishReason;
				try {
					const answered = await this.#answer(
						args,
						prepared,
						this.#request(args, prepared, messages, schema, maxTokens)
					);
					const into = answered.batch ? batched : live;
					into.inputTokens += answered.charged.inputTokens;
					into.outputTokens += answered.charged.outputTokens;
					batch ||= answered.batch;
					text = answered.response.text;
					finishReason = answered.response.finishReason;
				} catch (error) {
					if (error instanceof BatchWaitInterrupted) throw error;
					const failure = this.#providerFailure(error, prepared.slot);
					const code = failure.reason === 'provider_error' ? failure.code : 'aborted';
					return { ok: false, ...failure, ...(await finish('error', Math.max(0, round), code)) };
				}

				let parsed: unknown;
				let problem: string[] | undefined;
				try {
					parsed = JSON.parse(stripFence(text));
				} catch {
					problem = [
						finishReason === 'length'
							? 'The reply was cut off before the JSON was complete'
							: 'The reply is not valid JSON'
					];
				}
				if (!problem) {
					const checked = schema.safeParse(parsed);
					if (checked.success) {
						return { ok: true, value: checked.data, ...(await finish('ok', round)) };
					}
					problem = describeIssues(checked.error);
				}
				issues = problem;
				if (finishReason === 'length') {
					// A cut-off reply is not wrong, it is short: the same request goes again with twice
					// the room. Sending the cut text back would ask a reasoning model, whose reply can
					// be all thinking and no text, to repair an empty turn, which providers refuse.
					maxTokens = Math.min(maxTokens * 2, MAX_OUTPUT_TOKENS);
					continue;
				}
				if (text.trim() !== '') messages.push({ role: 'assistant', content: text.slice(0, 8_000) });
				messages.push({ role: 'user', content: repairMessage(issues) });
			}
			return {
				ok: false,
				reason: 'invalid_output',
				issues,
				...(await finish('invalid_output', maxRepairs, 'invalid_output'))
			};
		} finally {
			if (prepared.reservation) this.#reservations.delete(prepared.reservation);
		}
	}

	#providerFailure(error: unknown, slot: ResolvedSlot): Failure {
		if (error instanceof ProviderError) {
			if (error.code === 'aborted') return { reason: 'aborted', message: 'The call was cancelled' };
			return {
				reason: 'provider_error',
				code: error.code,
				status: error.status,
				message: redact(error.message, slot.apiKey)
			};
		}
		return {
			reason: 'provider_error',
			code: 'unexpected',
			status: undefined,
			message: 'The provider call failed unexpectedly'
		};
	}

	/** One call that returns text. */
	async generateText(args: CallArgs): Promise<TextResult> {
		const gate = await this.#prepare(args, true);
		if (!gate.ok) {
			await this.#logBlocked(args, gate.slot, gate.failure);
			return { ok: false, ...gate.failure };
		}
		const prepared = gate.prepared;
		try {
			const started = performance.now();
			const none: Usage = { inputTokens: 0, outputTokens: 0 };
			let answered: Answered | undefined;
			const finish = async (status: 'ok' | 'error', errorCode?: string) => {
				const latencyMs = Math.round(performance.now() - started);
				const batch = answered?.batch ?? false;
				const usage = { ...(answered?.charged ?? none) };
				const cost = batch ? this.#cost(prepared, none, usage) : this.#cost(prepared, usage, none);
				const callId = await this.#log(args, prepared.slot, {
					status,
					errorCode,
					usage,
					cost,
					latencyMs,
					repairRounds: 0,
					batch
				});
				return this.#meta(prepared, args, {
					callId,
					usage,
					cost,
					latencyMs,
					repairRounds: 0,
					batch
				});
			};
			try {
				answered = await this.#answer(args, prepared, this.#request(args, prepared, args.messages));
				return {
					ok: true,
					text: answered.response.text,
					finishReason: answered.response.finishReason,
					...(await finish('ok'))
				};
			} catch (error) {
				if (error instanceof BatchWaitInterrupted) throw error;
				const failure = this.#providerFailure(error, prepared.slot);
				return {
					ok: false,
					...failure,
					...(await finish('error', failure.reason === 'provider_error' ? failure.code : 'aborted'))
				};
			}
		} finally {
			if (prepared.reservation) this.#reservations.delete(prepared.reservation);
		}
	}

	/**
	 * A streamed text call, for the tutor and the explainer. The budget is checked before the
	 * first byte. The row of the call is written when the stream ends, fails or is abandoned.
	 */
	async streamText(args: CallArgs): Promise<StreamResult> {
		const gate = await this.#prepare(args);
		if (!gate.ok) {
			await this.#logBlocked(args, gate.slot, gate.failure);
			return { ok: false, failure: gate.failure };
		}
		const prepared = gate.prepared;
		const started = performance.now();
		const usage: Usage = { inputTokens: 0, outputTokens: 0 };
		let status: 'ok' | 'error' = 'error';
		let errorCode: string | undefined = 'abandoned';
		let resolveFinished!: (value: { status: 'ok' | 'error'; meta: CallMeta }) => void;
		const finished = new Promise<{ status: 'ok' | 'error'; meta: CallMeta }>((resolve) => {
			resolveFinished = resolve;
		});
		const log = this.#log.bind(this);
		const meta = this.#meta.bind(this);
		const request = this.#request(args, prepared, args.messages);

		async function* run(): AsyncGenerator<string> {
			try {
				for await (const event of prepared.adapter.stream(request, args.signal)) {
					if (event.type === 'text') yield event.delta;
					else {
						usage.inputTokens = event.usage.inputTokens;
						usage.outputTokens = event.usage.outputTokens;
						status = 'ok';
						errorCode = undefined;
					}
				}
			} catch (error) {
				errorCode = error instanceof ProviderError ? error.code : 'unexpected';
				throw error instanceof ProviderError
					? new ProviderError(error.code, error.status)
					: new ProviderError('network');
			} finally {
				const latencyMs = Math.round(performance.now() - started);
				const cost = costMicroUsd(usage, prepared.price);
				const callId = await log(args, prepared.slot, {
					status,
					errorCode,
					usage,
					cost,
					latencyMs,
					repairRounds: 0
				});
				resolveFinished({
					status,
					meta: meta(prepared, args, {
						callId,
						usage: { ...usage },
						cost,
						latencyMs,
						repairRounds: 0
					})
				});
			}
		}
		return { ok: true, text: run(), finished };
	}
}

export function createGateway(options: GatewayOptions): Gateway {
	return new Gateway(options);
}
