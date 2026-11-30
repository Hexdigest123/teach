// The soak test of uploads on the Bun adapter (docs/13, "Soak test"; M11 exit criterion "repeated
// large uploads leave memory flat, otherwise the web app is switched to the Node adapter").
//
// It posts many files at once to the source upload of a course, the way the upload form does, and
// watches the resident memory of the web process before, during and after. It needs a running
// production build (`bun run build && bun run start`, or the web container), a signed-in session, and
// a way to read the memory of the server.
//
//   bun deploy/soak/upload-soak.ts --url https://teach.example.org --course <course id> \
//     --cookie-file session.cookie --health-token-file secrets/health_token
//
// The request is the contract of the sources page: POST <url>/courses/<course>/sources?/upload as
// multipart form data with the fields `file`, `kind` and `examRole`, the header `x-sveltekit-action:
// true`, the session cookie, and an Origin that is the site's own (the CSRF check of SvelteKit). A
// SvelteKit action answers 200 with {"type":"success",...}; a failed file is a success of the action
// with a failed outcome inside, which this script counts as a failure as well when it says so.
//
// Memory is read from `GET <url>/health?detail` with the bearer token HEALTH_TOKEN (the `process.rssBytes`
// of the server), or from /proc/<pid>/status with --pid when the server runs on this machine.
//
// Exit codes: 0 memory stayed flat and every upload went through, 1 it did not, 2 a usage error.
import { readFileSync } from 'node:fs';

export interface SoakOptions {
	url: string;
	/** One course id, or several separated by commas, used in turn: a course takes only so many bytes. */
	course: string;
	cookie: string;
	/** Bearer token of `GET /health?detail`; or read the memory of a process by `pid`. */
	healthToken?: string;
	pid?: number;
	/** Files to upload in all. */
	files: number;
	/** Uploads in flight at once. */
	concurrency: number;
	/** Size of each file in megabytes. */
	sizeMb: number;
	/** Uploads before the baseline is taken, at rest: the heap and the pools fill during these. */
	warmup: number;
	/** How much the resident memory at rest may grow from the baseline to the end, in megabytes. */
	toleranceMb: number;
	kind: string;
	/** Milliseconds to wait before each reading at rest, for the server to let go of what it held. */
	settleMs: number;
}

export const defaults = {
	files: 200,
	concurrency: 8,
	sizeMb: 5,
	warmup: 20,
	toleranceMb: 96,
	kind: 'lecture',
	settleMs: 3_000
} as const;

export interface Reading {
	/** Uploads that had finished when the reading was taken. */
	after: number;
	rssMb: number;
}

export interface SoakResult {
	ok: boolean;
	uploaded: number;
	failed: number;
	/** What went wrong, one line each, for the report. */
	problems: string[];
	baselineMb: number | undefined;
	finalMb: number | undefined;
	peakMb: number | undefined;
	readings: Reading[];
}

/** A file of `sizeMb` megabytes of Markdown text, different from every other: the first line is unique. */
export function makeFile(index: number, sizeMb: number, salt: string): File {
	const line = `Soak line of a lecture note, with a few words in it to look like text. ${salt}\n`;
	const target = Math.max(1, Math.floor(sizeMb * 1_048_576));
	const header = `# Soak ${salt} ${index}\n\n`;
	const body = line
		.repeat(Math.ceil((target - header.length) / line.length))
		.slice(0, target - header.length);
	return new File([header, body], `soak-${salt}-${index}.md`, { type: 'text/markdown' });
}

async function readMemory(options: SoakOptions): Promise<number> {
	if (options.pid !== undefined) {
		const status = readFileSync(`/proc/${options.pid}/status`, 'utf8');
		const match = /^VmRSS:\s+(\d+) kB/m.exec(status);
		if (match === null) throw new Error('VmRSS is not in /proc/<pid>/status');
		return Number(match[1]) / 1_024;
	}
	const response = await fetch(new URL('/health?detail', options.url), {
		headers: { authorization: `Bearer ${options.healthToken ?? ''}` },
		signal: AbortSignal.timeout(10_000)
	});
	if (response.status === 404)
		throw new Error('the detailed health report is off: HEALTH_TOKEN is not set on the server');
	if (response.status === 401) throw new Error('the health token is wrong');
	const body = (await response.json()) as { process?: { rssBytes?: number } };
	const rss = body.process?.rssBytes;
	if (typeof rss !== 'number') throw new Error('the health report has no process.rssBytes');
	return rss / 1_048_576;
}

/** Uploads one file; undefined when it went through, and the reason when it did not. */
async function upload(
	options: SoakOptions,
	course: string,
	file: File
): Promise<string | undefined> {
	const body = new FormData();
	body.append('file', file);
	body.append('kind', options.kind);
	body.append('examRole', '');
	try {
		const response = await fetch(
			new URL(`/courses/${encodeURIComponent(course)}/sources?/upload`, options.url),
			{
				method: 'POST',
				body,
				headers: {
					cookie: options.cookie,
					origin: new URL(options.url).origin,
					'x-sveltekit-action': 'true',
					accept: 'application/json'
				},
				redirect: 'manual',
				signal: AbortSignal.timeout(120_000)
			}
		);
		const text = await response.text();
		if (response.status !== 200) return `${file.name}: status ${response.status}`;
		if (!text.includes('"type":"success"')) return `${file.name}: the action did not succeed`;
		// A file that was refused is a success of the action with a status inside the outcome.
		if (/\bfailed\b|too_large|infected|invalid_file|unsupported/.test(text)) {
			return `${file.name}: the file was refused (${(/too_large|infected|invalid_file|unsupported|failed/.exec(text) ?? ['?'])[0]})`;
		}
		return undefined;
	} catch (error) {
		return `${file.name}: ${error instanceof Error ? error.name : 'error'}`;
	}
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs the soak and judges it. The memory is compared at rest: after the warm-up, once the server has had
 * `settleMs` to let go of what it held, and again after the last upload and the same wait. A server that
 * leaks does not come back to where it was; one that merely holds the bodies of the uploads in flight
 * does. The readings in between are the peak, which is reported and not judged. `log` gets a line for
 * each step.
 */
export async function runSoak(
	options: SoakOptions,
	log: (line: string) => void = () => {}
): Promise<SoakResult> {
	const readings: Reading[] = [];
	const problems: string[] = [];
	const courses = options.course
		.split(',')
		.map((course) => course.trim())
		.filter((course) => course !== '');
	let done = 0;
	let failed = 0;
	let next = 0;
	const salt = Math.random().toString(36).slice(2, 8);
	const everyReading = Math.max(1, Math.floor(options.files / 10));

	const record = async (): Promise<Reading> => {
		const rssMb = await readMemory(options);
		const reading = { after: done, rssMb };
		readings.push(reading);
		log(`after ${done} uploads: ${rssMb.toFixed(0)} MB resident`);
		return reading;
	};

	// Uploads until `limit` files have been started, `concurrency` at a time.
	const phase = async (limit: number, sample: boolean): Promise<void> => {
		const worker = async (): Promise<void> => {
			for (;;) {
				if (next >= limit) return;
				const index = next++;
				const course = courses[index % courses.length] ?? options.course;
				const problem = await upload(options, course, makeFile(index, options.sizeMb, salt));
				done += 1;
				if (problem !== undefined) {
					failed += 1;
					if (problems.length < 10) problems.push(problem);
				}
				if (sample && done % everyReading === 0) {
					await record().catch((error: unknown) => {
						problems.push(`memory: ${error instanceof Error ? error.message : 'unreadable'}`);
					});
				}
			}
		};
		await Promise.all(Array.from({ length: options.concurrency }, worker));
	};

	await record();
	const warmup = Math.min(options.warmup, options.files);
	await phase(warmup, false);
	await sleep(options.settleMs);
	const baseline = await record();
	await phase(options.files, true);
	await sleep(options.settleMs);
	const final = await record();

	const peak = Math.max(
		...readings.filter((reading) => reading.after > baseline.after).map((r) => r.rssMb)
	);
	if (options.files <= options.warmup) {
		problems.push('there were not enough uploads after the warm-up to judge the memory');
	} else if (final.rssMb - baseline.rssMb > options.toleranceMb) {
		problems.push(
			`memory at rest grew from ${baseline.rssMb.toFixed(0)} MB to ${final.rssMb.toFixed(0)} MB, more than ${options.toleranceMb} MB`
		);
	}
	if (failed > 0) problems.unshift(`${failed} of ${options.files} uploads failed`);

	return {
		ok: problems.length === 0,
		uploaded: options.files - failed,
		failed,
		problems,
		baselineMb: baseline.rssMb,
		finalMb: final.rssMb,
		peakMb: Number.isFinite(peak) ? peak : undefined,
		readings
	};
}

// ---- The command line ----

function parseArguments(argv: readonly string[]): SoakOptions {
	const values = new Map<string, string>();
	for (let index = 0; index < argv.length; index += 2) {
		const name = argv[index];
		const value = argv[index + 1];
		if (name === undefined || !name.startsWith('--') || value === undefined) {
			throw new Error(`unexpected argument ${name ?? ''}`);
		}
		values.set(name.slice(2), value);
	}
	const text = (name: string, fallback?: string): string => {
		const value = values.get(name) ?? fallback;
		if (value === undefined || value === '') throw new Error(`--${name} is needed`);
		return value;
	};
	const fromFile = (name: string): string | undefined => {
		const path = values.get(`${name}-file`);
		return path === undefined ? undefined : readFileSync(path, 'utf8').trim();
	};
	const count = (name: string, fallback: number): number => {
		const raw = values.get(name);
		if (raw === undefined) return fallback;
		const value = Number(raw);
		if (!Number.isFinite(value) || value <= 0) throw new Error(`--${name} is a positive number`);
		return value;
	};
	const cookie = fromFile('cookie') ?? values.get('cookie') ?? process.env.SOAK_COOKIE;
	if (cookie === undefined || cookie === '')
		throw new Error('--cookie-file (the session cookie) is needed');
	const healthToken = fromFile('health-token') ?? process.env.HEALTH_TOKEN;
	const pid = values.has('pid') ? count('pid', 0) : undefined;
	if (healthToken === undefined && pid === undefined) {
		throw new Error('the memory of the server is read with --health-token-file or --pid');
	}
	return {
		url: text('url'),
		course: text('course'),
		cookie,
		healthToken,
		pid,
		files: count('files', defaults.files),
		concurrency: count('concurrency', defaults.concurrency),
		sizeMb: count('size-mb', defaults.sizeMb),
		warmup: count('warmup', defaults.warmup),
		toleranceMb: count('tolerance-mb', defaults.toleranceMb),
		kind: text('kind', defaults.kind),
		settleMs: count('settle-ms', defaults.settleMs)
	};
}

if (import.meta.main) {
	let options: SoakOptions;
	try {
		options = parseArguments(process.argv.slice(2));
	} catch (error) {
		console.error(`upload-soak: ${error instanceof Error ? error.message : 'invalid arguments'}`);
		process.exit(2);
	}
	const result = await runSoak(options, (line) => console.error(line));
	console.log(
		JSON.stringify({
			ok: result.ok,
			uploaded: result.uploaded,
			failed: result.failed,
			baselineMb: result.baselineMb,
			finalMb: result.finalMb,
			peakMb: result.peakMb,
			problems: result.problems
		})
	);
	process.exit(result.ok ? 0 : 1);
}
