import { isWire, type Wire } from './wire';

/** Limits a request may lower. The service rejects anything above its ceiling. */
export interface RunLimits {
	wallSeconds?: number;
	cpuSeconds?: number;
	inputSeconds?: number;
	memoryMb?: number;
	processes?: number;
	fileSizeKb?: number;
	tmpKb?: number;
	openFiles?: number;
	outputBytes?: number;
	stdoutBytes?: number;
	stderrBytes?: number;
}

const LIMIT_KEYS: Record<keyof RunLimits, string> = {
	wallSeconds: 'wall_seconds',
	cpuSeconds: 'cpu_seconds',
	inputSeconds: 'input_seconds',
	memoryMb: 'memory_mb',
	processes: 'processes',
	fileSizeKb: 'file_size_kb',
	tmpKb: 'tmp_kb',
	openFiles: 'open_files',
	outputBytes: 'output_bytes',
	stdoutBytes: 'stdout_bytes',
	stderrBytes: 'stderr_bytes'
};

export interface RunRequest {
	code: string;
	/** Name of the function to call. */
	entry: string;
	/** One argument list per call. */
	inputs: Wire[][];
	limits?: RunLimits;
}

/**
 * How the execution ended. Everything but `ok` and `load_error` means the code
 * did not finish all calls; the calls that did finish are in `results`.
 */
export type RunStatus =
	| 'ok'
	| 'load_error'
	| 'timeout'
	| 'cpu_limit'
	| 'killed'
	| 'crashed'
	| 'exited_early'
	| 'output_limit';

export interface CallError {
	type: string;
	message: string;
}

export type CallResult =
	| {
			index: number;
			ok: true;
			value: Wire;
			stdout: string;
			stdoutTruncated: boolean;
			wallMs: number;
			cpuMs: number;
	  }
	| {
			index: number;
			ok: false;
			error: CallError;
			stdout: string;
			stdoutTruncated: boolean;
			wallMs: number;
			cpuMs: number;
	  };

export interface Isolation {
	name: string;
	/** `gvisor` or `weak`. Anything but `gvisor` must not serve real learners. */
	level: string;
}

/** Data only. There is no verdict field and there never will be. */
export interface RunResponse {
	status: RunStatus;
	results: CallResult[];
	stderr: string;
	stderrTruncated: boolean;
	exitCode: number | null;
	signal: string | null;
	timing: { wallMs: number; cpuMs: number | null };
	isolation: Isolation;
	loadError?: { error: CallError; stdout: string };
}

export type RunnerErrorCode =
	'unreachable' | 'timeout' | 'busy' | 'invalid_request' | 'server_error' | 'bad_response';

export class RunnerError extends Error {
	override readonly name = 'RunnerError';
	constructor(
		readonly code: RunnerErrorCode,
		message: string
	) {
		super(message);
	}
}

export interface RunnerClientOptions {
	baseUrl: string;
	fetch?: typeof fetch;
	/** Added to the request's wall limit to get the HTTP timeout. */
	slackMs?: number;
}

const DEFAULT_WALL_SECONDS = 10;
const STATUSES = new Set<string>([
	'ok',
	'load_error',
	'timeout',
	'cpu_limit',
	'killed',
	'crashed',
	'exited_early',
	'output_limit'
]);

export interface Runner {
	run(request: RunRequest): Promise<RunResponse>;
}

export class RunnerClient implements Runner {
	private readonly base: string;
	private readonly fetchImpl: typeof fetch;
	private readonly slackMs: number;

	constructor(options: RunnerClientOptions) {
		this.base = options.baseUrl.replace(/\/+$/, '');
		this.fetchImpl = options.fetch ?? fetch;
		this.slackMs = options.slackMs ?? 15_000;
	}

	async health(): Promise<{ isolation: Isolation }> {
		const body = await this.request('GET', '/health', undefined, 5_000);
		const isolation = parseIsolation((body as { isolation?: unknown } | null)?.isolation);
		if (!isolation) throw new RunnerError('bad_response', 'health response has no isolation');
		return { isolation };
	}

	async run(request: RunRequest): Promise<RunResponse> {
		const limits: Record<string, number> = {};
		for (const key of Object.keys(LIMIT_KEYS) as (keyof RunLimits)[]) {
			const value = request.limits?.[key];
			if (value !== undefined) limits[LIMIT_KEYS[key]] = value;
		}
		const wall = request.limits?.wallSeconds ?? DEFAULT_WALL_SECONDS;
		const body = await this.request(
			'POST',
			'/run',
			{ code: request.code, entry: request.entry, inputs: request.inputs, limits },
			wall * 1000 + this.slackMs
		);
		return parseRunResponse(body);
	}

	private async request(
		method: 'GET' | 'POST',
		path: string,
		payload: unknown,
		timeoutMs: number
	): Promise<unknown> {
		let response: Response;
		try {
			response = await this.fetchImpl(`${this.base}${path}`, {
				method,
				headers: payload === undefined ? undefined : { 'Content-Type': 'application/json' },
				body: payload === undefined ? undefined : JSON.stringify(payload),
				signal: AbortSignal.timeout(timeoutMs)
			});
		} catch (error) {
			if (
				error instanceof Error &&
				(error.name === 'TimeoutError' || error.name === 'AbortError')
			) {
				throw new RunnerError('timeout', 'the runner did not answer in time');
			}
			throw new RunnerError('unreachable', 'the runner could not be reached');
		}
		let body: unknown;
		try {
			body = await response.json();
		} catch {
			throw new RunnerError(
				response.status >= 500 ? 'server_error' : 'bad_response',
				`the runner answered ${response.status} without JSON`
			);
		}
		if (response.ok) return body;
		const problem = (body as { error?: { code?: unknown; message?: unknown } } | null)?.error;
		const message =
			typeof problem?.message === 'string' ? problem.message : `status ${response.status}`;
		if (response.status === 503) throw new RunnerError('busy', message);
		if (response.status >= 400 && response.status < 500)
			throw new RunnerError('invalid_request', message);
		throw new RunnerError('server_error', message);
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseIsolation(value: unknown): Isolation | null {
	if (!isRecord(value) || typeof value.name !== 'string' || typeof value.level !== 'string') {
		return null;
	}
	return { name: value.name, level: value.level };
}

function parseError(value: unknown): CallError | null {
	if (!isRecord(value) || typeof value.type !== 'string' || typeof value.message !== 'string') {
		return null;
	}
	return { type: value.type, message: value.message };
}

function parseResult(value: unknown): CallResult | null {
	if (!isRecord(value) || typeof value.index !== 'number' || typeof value.stdout !== 'string') {
		return null;
	}
	const common = {
		index: value.index,
		stdout: value.stdout,
		stdoutTruncated: value.stdoutTruncated === true,
		wallMs: typeof value.wallMs === 'number' ? value.wallMs : 0,
		cpuMs: typeof value.cpuMs === 'number' ? value.cpuMs : 0
	};
	if (value.ok === true) {
		if (!isWire(value.value)) return null;
		return { ...common, ok: true, value: value.value };
	}
	const error = parseError(value.error);
	return error ? { ...common, ok: false, error } : null;
}

/** Everything in the response is untrusted: check its shape before use. */
export function parseRunResponse(body: unknown): RunResponse {
	const bad = (what: string) => new RunnerError('bad_response', `malformed run response: ${what}`);
	if (!isRecord(body)) throw bad('not an object');
	if (typeof body.status !== 'string' || !STATUSES.has(body.status)) throw bad('status');
	if (!Array.isArray(body.results)) throw bad('results');
	const results: CallResult[] = [];
	for (const raw of body.results) {
		const parsed = parseResult(raw);
		if (!parsed) throw bad('result');
		results.push(parsed);
	}
	const isolation = parseIsolation(body.isolation);
	if (!isolation) throw bad('isolation');
	const timing = body.timing;
	if (!isRecord(timing) || typeof timing.wallMs !== 'number') throw bad('timing');
	const response: RunResponse = {
		status: body.status as RunStatus,
		results,
		stderr: typeof body.stderr === 'string' ? body.stderr : '',
		stderrTruncated: body.stderrTruncated === true,
		exitCode: typeof body.exitCode === 'number' ? body.exitCode : null,
		signal: typeof body.signal === 'string' ? body.signal : null,
		timing: {
			wallMs: timing.wallMs,
			cpuMs: typeof timing.cpuMs === 'number' ? timing.cpuMs : null
		},
		isolation
	};
	if (isRecord(body.loadError)) {
		const error = parseError(body.loadError.error);
		if (!error) throw bad('loadError');
		response.loadError = {
			error,
			stdout: typeof body.loadError.stdout === 'string' ? body.loadError.stdout : ''
		};
	}
	return response;
}
