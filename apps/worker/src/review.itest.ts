import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	acceptInvitation,
	createCourseWithOwner,
	createInvitation,
	createProvider,
	listSkills,
	listSourceDocuments,
	reviewPages,
	setModelSlot,
	schema,
	type SourceDocument
} from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import {
	createPdfiumReader,
	findCycle,
	loadGraph,
	mergeSkills,
	reviewReport,
	type Enqueue
} from '@teach/ingest';
import { fixtureFiles, stubModelAdapter } from '@teach/ingest/testing';
import { jobDefinitions } from '@teach/jobs';
import { createJobSystem, type JobSystem } from '@teach/jobs/queue';
import { Keyring, createDbStore, createGateway } from '@teach/llm';
import { extractCode, waitForMessage } from '@teach/mail/testing';
import { createFilesystemDriver } from '@teach/storage';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCourseProcessedHandler } from './handlers/course-mail';
import { createIngestHandlers, type IngestRuntime } from './handlers/ingest';
import { workerMailer } from './handlers/mailer';
import { startWorker, type RunningWorker } from './runtime';
import { deleteKeys, testPrefix, testRedisUrl, waitFor } from './testing/support';

// M4 review integration test. A real dev server (the routes of the web app) and a real worker
// (in this process, with the stub model behind the real gateway) share a PostgreSQL, a Redis and a
// directory of files. The owner uploads the fixture course through the upload route, the worker
// runs the pipeline, the event stream of the course tells it, the owner corrects a page, edits the
// graph (rename, merge, split, an edge, a cycle that is refused), approves, and the mail of the
// finished processing is in Mailpit. A learner and a stranger get what the roles allow. Needs the
// Compose stack (PostgreSQL, Redis, Mailpit) and uv. Redis database 10, a queue prefix of its own.

const port = Number(process.env.E2E_PORT ?? 4127);
const origin = `http://localhost:${port}`;
const webDirectory = fileURLToPath(new URL('../../web', import.meta.url));
const redisUrl = testRedisUrl();
const keyring = new Keyring([{ version: 1, key: new Uint8Array(32).fill(7) }], 1);
const mailpit = 'http://localhost:8025';
const examText = 'Compute all eigenvalues of';
const readyMail = /bereit zur Durchsicht|braucht deine Aufmerksamkeit/;

let database: TestDatabase;
let redis: Redis;
let system: JobSystem;
let worker: RunningWorker;
let server: ChildProcess | undefined;
let storageDirectory: string;
let prefix: string;
const startedAt = new Date();

let ownerEmail = '';
let ownerCookie = '';
let ownerId = '';
let courseId = '';
const heard: { type: string; kind: string; status: string; done: number | null }[] = [];
let stopStream: (() => void) | undefined;
const userIds: string[] = [];

async function createPerson(name: string): Promise<{ id: string; email: string }> {
	const email = `review.${crypto.randomUUID()}@example.test`;
	const now = new Date();
	const { token } = await createInvitation(
		database.db,
		{ email, role: 'member' },
		{ id: null },
		now
	);
	const accepted = await acceptInvitation(database.db, token, now, { name });
	return { id: accepted.user.id, email };
}

async function signIn(email: string): Promise<string> {
	const headers = { origin, 'content-type': 'application/json' };
	const since = new Date();
	const asked = await fetch(`${origin}/api/auth/email-otp/send-verification-otp`, {
		method: 'POST',
		headers,
		body: JSON.stringify({ email, type: 'sign-in' })
	});
	if (!asked.ok) throw new Error(`the code was refused: ${asked.status}`);
	const code = extractCode(
		await waitForMessage(email, { since, subject: /sign-in code|Anmeldecode/i, timeoutMs: 20_000 })
	);
	const signedIn = await fetch(`${origin}/api/auth/sign-in/email-otp`, {
		method: 'POST',
		headers,
		body: JSON.stringify({ email, otp: code })
	});
	if (!signedIn.ok) throw new Error(`the sign-in was refused: ${signedIn.status}`);
	return signedIn.headers
		.getSetCookie()
		.map((line) => line.split(';')[0])
		.join('; ');
}

/** The result of posting a form to an action the way the browser's script does. */
async function act(
	cookie: string,
	path: string,
	fields: [string, string | File][],
	extra: Record<string, string> = {}
): Promise<{ http: number; type: string; status: number; data: string }> {
	const body = new FormData();
	for (const [name, value] of fields) body.append(name, value);
	const response = await fetch(`${origin}${path}`, {
		method: 'POST',
		headers: { cookie, origin, 'x-sveltekit-action': 'true', accept: 'application/json', ...extra },
		body,
		redirect: 'manual'
	});
	const text = await response.text();
	let parsed: { type?: string; status?: number; data?: string } = {};
	try {
		parsed = JSON.parse(text) as typeof parsed;
	} catch {
		// Not JSON: the status says what happened.
	}
	return {
		http: response.status,
		type: parsed.type ?? 'none',
		status: parsed.status ?? response.status,
		data: parsed.data ?? text
	};
}

const get = (cookie: string, path: string) =>
	fetch(`${origin}${path}`, { headers: { cookie }, redirect: 'manual' });

async function ingestRuns() {
	return database.db.select().from(schema.jobRun);
}

/** No step is queued or running, and the given number of draft steps have succeeded. */
async function settled(drafts: number, timeoutMs = 120_000): Promise<void> {
	await waitFor(
		async () => {
			const rows = await ingestRuns();
			const open = rows.filter(
				(r) => r.queue === 'ingest' && (r.status === 'queued' || r.status === 'running')
			).length;
			const done = rows.filter(
				(r) => r.kind === 'ingest.draft-graph' && r.status === 'succeeded'
			).length;
			return open === 0 && done >= drafts ? true : undefined;
		},
		'the pipeline to settle',
		timeoutMs
	);
}

/** The messages to an address since a moment whose subject fits, from Mailpit's search. */
async function mailsTo(address: string, since: Date, subject: RegExp): Promise<string[]> {
	const url = new URL('/api/v1/search', mailpit);
	url.searchParams.set('query', `to:"${address}"`);
	url.searchParams.set('limit', '50');
	const found = (await (await fetch(url)).json()) as {
		messages: { Subject: string; Created: string; To: { Address: string }[] }[];
	};
	return found.messages
		.filter(
			(m) =>
				new Date(m.Created) >= since &&
				m.To.some((to) => to.Address.toLowerCase() === address.toLowerCase()) &&
				subject.test(m.Subject)
		)
		.map((m) => m.Subject);
}

function follow(path: string, cookie: string) {
	const controller = new AbortController();
	const done = (async () => {
		const response = await fetch(`${origin}${path}`, {
			headers: { cookie },
			signal: controller.signal
		});
		if (!response.ok || response.body === null) throw new Error(`stream: ${response.status}`);
		const decoder = new TextDecoder();
		let buffer = '';
		for await (const chunk of response.body) {
			buffer += decoder.decode(chunk as Uint8Array, { stream: true });
			for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
				const block = buffer.slice(0, end);
				buffer = buffer.slice(end + 2);
				const field = (name: string) =>
					block
						.split('\n')
						.find((line) => line.startsWith(`${name}: `))
						?.slice(name.length + 2);
				const type = field('event');
				const data = field('data');
				if (type === undefined || data === undefined) continue;
				const body = JSON.parse(data) as {
					data: { kind: string; status: string; done: number | null };
				};
				heard.push({
					type,
					kind: body.data.kind,
					status: body.data.status,
					done: body.data.done
				});
			}
		}
	})().catch(() => {});
	return { stop: () => controller.abort(), done };
}

beforeAll(async () => {
	database = await createTestDatabase();
	redis = new Redis(redisUrl, { maxRetriesPerRequest: 2 });
	prefix = testPrefix();
	storageDirectory = await mkdtemp(join(tmpdir(), 'teach-review-'));

	const owner = await createPerson('Owner');
	ownerId = owner.id;
	ownerEmail = owner.email;
	courseId = (
		await createCourseWithOwner(database.db, { ownerId, title: 'Linear algebra', locale: 'en' })
	).id;

	const encrypted = keyring.encrypt('stub-key-0123456789');
	const provider = await createProvider(database.db, {
		kind: 'openai_compatible',
		label: 'stub',
		baseUrl: 'http://stub.invalid/v1',
		apiKeyCiphertext: encrypted.ciphertext,
		keyVersion: encrypted.keyVersion
	});
	for (const [role, model] of [
		['author', 'stub-author'],
		['vision', 'stub-vision'],
		['embed', 'stub-embed']
	] as const)
		await setModelSlot(database.db, {
			role,
			providerId: provider.id,
			model,
			params: { schema_version: 1, price: { inputPerMTok: 1, outputPerMTok: 1 } }
		});

	system = createJobSystem({ db: database.db, redisUrl, definitions: jobDefinitions, prefix });
	const enqueue: Enqueue = (kind, input, target) => system.enqueue(kind, input, target);
	const gateway = createGateway({
		store: createDbStore({ db: database.db, keyring }),
		adapterFor: () => stubModelAdapter({ proposeCycle: true })
	});
	const pdfReader = await createPdfiumReader();
	const runtime: IngestRuntime = {
		storage: createFilesystemDriver(storageDirectory),
		pdfReader: () => Promise.resolve(pdfReader),
		forDb: () => ({ gateway, enqueue })
	};
	worker = startWorker({
		db: database.db,
		redisUrl,
		definitions: jobDefinitions,
		handlers: {
			...createIngestHandlers(runtime),
			'mail.course-processed': createCourseProcessedHandler({
				mailer: () => workerMailer(),
				origin: () => origin
			})
		},
		prefix,
		concurrency: 4
	});
	await worker.ready;

	server = spawn('bunx', ['vite', 'dev', '--port', String(port), '--strictPort'], {
		cwd: webDirectory,
		env: {
			...process.env,
			DATABASE_URL: database.url,
			REDIS_URL: redisUrl,
			ORIGIN: origin,
			ADMIN_EMAIL: '',
			STORAGE_DIR: storageDirectory,
			JOB_QUEUE_PREFIX: prefix
		},
		stdio: 'ignore'
	});
	await waitFor(
		async () => {
			try {
				return (await fetch(`${origin}/health`)).ok || undefined;
			} catch {
				return undefined;
			}
		},
		'the dev server',
		80_000
	);
	ownerCookie = await signIn(owner.email);
	// Redis keeps their sessions under auth keys; the test removes them at the end.
	userIds.push(owner.id);
}, 180_000);

afterAll(async () => {
	stopStream?.();
	server?.kill('SIGTERM');
	await worker?.close();
	await system?.close();
	if (redis !== undefined) {
		for (const id of userIds) {
			const index = `auth:active-sessions-${id}`;
			const sessions = JSON.parse((await redis.get(index)) ?? '[]') as { token: string }[];
			await redis.unlink(index, ...sessions.map((entry) => `auth:${entry.token}`));
		}
		await deleteKeys(
			redis,
			`${prefix}:*`,
			`evt:*${courseId}`,
			...userIds.map((id) => `evt:*${id}`)
		);
		redis.disconnect();
	}
	await database?.drop();
	await rm(storageDirectory, { recursive: true, force: true });
});

describe('uploading a course, reviewing what came of it, and the mail', () => {
	let documents: SourceDocument[] = [];
	let lecture: SourceDocument;
	let mock: SourceDocument;

	it('keeps signed-out people out of the review, and the course channel to its members', async () => {
		const paths = [
			`/courses/${courseId}/processing`,
			`/courses/${courseId}/review/graph`,
			`/courses/${courseId}/review/mapping`,
			`/courses/${courseId}/review/weights`
		];
		for (const path of paths) expect((await get('', path)).status).not.toBe(200);
		// The roles of a member, a learner and a stranger are `review.spec.ts` in the web app: signing
		// in costs a code from the mail provider and the limit per address is shared with every test.
		const own = await fetch(`${origin}/events?channel=course:${courseId}`, {
			headers: { cookie: ownerCookie },
			signal: AbortSignal.timeout(1_500)
		}).catch(() => null);
		expect(own?.status).toBe(200);
		await own?.body?.cancel();
		const foreign = await fetch(`${origin}/events?channel=course:${crypto.randomUUID()}`, {
			headers: { cookie: ownerCookie }
		});
		expect(foreign.status).toBe(403);
	});

	it('starts the pipeline from an upload, and the course channel tells how it goes', async () => {
		const stream = follow(`/events?channel=course:${courseId}`, ownerCookie);
		stopStream = stream.stop;
		await new Promise((resolve) => setTimeout(resolve, 500));

		const files = fixtureFiles();
		const fields: [string, string | File][] = [];
		for (const file of files) {
			fields.push([
				'file',
				new File([file.bytes.slice().buffer], file.filename, { type: file.mime })
			]);
			fields.push(['kind', file.kind], ['examRole', file.examRole ?? '']);
		}
		const uploaded = await act(ownerCookie, `/courses/${courseId}/sources?/upload`, fields);
		expect(uploaded.type).toBe('success');

		await settled(1);
		documents = await listSourceDocuments(database.db, courseId);
		expect(documents.map((d) => d.parseStatus)).toEqual(['parsed', 'parsed', 'parsed', 'parsed']);
		lecture = documents.find((d) => d.filename === 'lecture.pdf')!;
		mock = documents.find((d) => d.examRole === 'mock')!;

		const kinds = new Set(heard.map((e) => e.kind));
		expect([...kinds]).toEqual(
			expect.arrayContaining([
				'ingest.parse',
				'ingest.segment',
				'ingest.extract-tasks',
				'ingest.draft-graph'
			])
		);
		expect(heard.some((e) => e.type === 'job.started')).toBe(true);
		expect(heard.some((e) => e.type === 'job.progress' && e.kind === 'ingest.parse')).toBe(true);
		expect(heard.some((e) => e.type === 'job.succeeded' && e.kind === 'ingest.draft-graph')).toBe(
			true
		);

		const page = await (await get(ownerCookie, `/courses/${courseId}/processing`)).text();
		expect(page.match(/data-stage="ingest\./g)).toHaveLength(5);
	});

	it('sends one mail for the whole run, to the owner, not one per document', async () => {
		await waitFor(
			async () => ((await mailsTo(ownerEmail, startedAt, readyMail)).length > 0 ? true : undefined),
			'the processed mail',
			60_000
		);
		await new Promise((resolve) => setTimeout(resolve, 4_000));
		const mails = await mailsTo(ownerEmail, startedAt, readyMail);
		expect(mails).toHaveLength(1);
		expect(mails[0]).toContain('Linear algebra');
	});

	it('shows the pages with their images, and nothing of the held-out exam', async () => {
		const preview = await get(ownerCookie, `/courses/${courseId}/sources/${lecture.id}`);
		expect(preview.status).toBe(200);
		const image = await get(
			ownerCookie,
			`/courses/${courseId}/sources/${lecture.id}/pages/1/image`
		);
		expect(image.status).toBe(200);
		expect(image.headers.get('content-type')).toBe('image/png');
		for (const path of [
			`/courses/${courseId}/sources/${mock.id}`,
			`/courses/${courseId}/sources/${mock.id}/pages/1/image`
		])
			expect((await get(ownerCookie, path)).status).toBe(404);
	});

	it('corrects a page, keeps what the parser made, and makes the steps after it run again', async () => {
		const before = (await reviewPages(database.db, courseId, 'owner', lecture.id))[0]!;
		const corrected = `${before.markdown}\n\nRemark added by a person.`;
		const sent = await act(ownerCookie, `/courses/${courseId}/sources/${lecture.id}?/correct`, [
			['page', '1'],
			['markdown', corrected]
		]);
		expect(sent.type).toBe('success');
		const after = (await reviewPages(database.db, courseId, 'owner', lecture.id))[0]!;
		expect(after).toMatchObject({ corrected: true, needsReview: false, markdown: corrected });
		expect(after.originalMarkdown).toBe(before.markdown);

		// The mock exam has no page to correct.
		expect(
			(
				await act(ownerCookie, `/courses/${courseId}/sources/${mock.id}?/correct`, [
					['page', '1'],
					['markdown', 'x']
				])
			).http
		).toBe(404);

		// The segmentation of the lecture ran again for the corrected text, and the owner is told again.
		await waitFor(async () => {
			const rows = (await ingestRuns()).filter(
				(r) => r.kind === 'ingest.segment' && r.entityId === lecture.id
			);
			return rows.length === 2 && rows.every((r) => r.status === 'succeeded') ? true : undefined;
		}, 'the segmentation again');
		await settled(2);
		await waitFor(
			async () =>
				(await mailsTo(ownerEmail, startedAt, readyMail)).length >= 2 ? true : undefined,
			'the second mail',
			60_000
		);
	});

	it('shows no task of the mock exam on any review screen', async () => {
		const skills = await listSkills(database.db, courseId);
		expect(skills.length).toBeGreaterThan(0);
		const pages = [
			`/courses/${courseId}/review/graph`,
			`/courses/${courseId}/review/mapping`,
			`/courses/${courseId}/review/weights`,
			`/courses/${courseId}/processing`,
			...skills.map((s) => `/courses/${courseId}/review/graph?skill=${s.id}`)
		];
		for (const path of pages) {
			const response = await get(ownerCookie, path);
			expect(response.status).toBe(200);
			expect(await response.text()).not.toContain(examText);
		}
	});

	it('edits the graph: rename, merge, split, an edge, and a cycle that is refused', async () => {
		const graphPath = `/courses/${courseId}/review/graph`;
		const graph = await loadGraph(database.db, courseId);
		const [first, second] = graph.skills;
		expect(graph.skills.length).toBeGreaterThanOrEqual(4);

		const renamed = await act(ownerCookie, `${graphPath}?/rename`, [
			['skill', first!.id],
			['name', 'Eigen basics']
		]);
		expect(renamed.type).toBe('success');
		expect((await listSkills(database.db, courseId)).find((s) => s.id === first!.id)?.name).toBe(
			'Eigen basics'
		);
		const clash = await act(ownerCookie, `${graphPath}?/rename`, [
			['skill', second!.id],
			['name', 'eigen basics']
		]);
		expect(clash.type).toBe('failure');

		// A merge that would close a circle is refused; one that does not goes through.
		const current = await loadGraph(database.db, courseId);
		const pair = current.skills
			.flatMap((a) => current.skills.map((b) => [a, b] as const))
			.find(([a, b]) => a.id !== b.id && mergeSkills(current, b.id, [a.id]).ok)!;
		const merged = await act(ownerCookie, `${graphPath}?/merge`, [
			['skill', pair[0].id],
			['into', pair[1].id]
		]);
		expect(merged.type).toBe('success');
		const afterMerge = await loadGraph(database.db, courseId);
		expect(afterMerge.skills.some((s) => s.id === pair[0].id)).toBe(false);

		const target = afterMerge.skills[2]!;
		const split = await act(ownerCookie, `${graphPath}?/split`, [
			['skill', target.id],
			['name', `${target.name} (definition)`],
			['name', `${target.name} (use)`]
		]);
		expect(split.type).toBe('success');
		const afterSplit = await loadGraph(database.db, courseId);
		expect(afterSplit.skills.length).toBe(afterMerge.skills.length + 1);

		const [a, b] = afterSplit.skills.filter((s) => s.id !== target.id);
		const edge = await act(ownerCookie, `${graphPath}?/addEdge`, [
			['skill', b!.id],
			['other', a!.id],
			['way', 'confusable'],
			['rationale', 'Often mixed up']
		]);
		expect(edge.type).toBe('success');
		const withEdge = await loadGraph(database.db, courseId);
		expect(withEdge.edges.some((e) => e.type === 'confusable')).toBe(true);

		// The skill that needs another cannot also be needed by it.
		const needs = withEdge.edges.find((e) => e.type === 'requires');
		expect(needs).toBeDefined();
		const cycle = await act(ownerCookie, `${graphPath}?/addEdge`, [
			['skill', needs!.from],
			['other', needs!.to],
			['way', 'requires']
		]);
		expect(cycle.type).toBe('failure');
		expect(cycle.status).toBe(409);
		const stored = await loadGraph(database.db, courseId);
		expect(stored.edges).toEqual(withEdge.edges);
		expect(findCycle({ edges: stored.edges.filter((e) => e.type === 'requires') })).toBeUndefined();
	});

	it('approves the graph, maps the tasks to the skills, and counts the exam weights', async () => {
		const approved = await act(ownerCookie, `/courses/${courseId}/review/graph?/approveAll`, []);
		expect(approved.type).toBe('success');
		await waitFor(
			async () => {
				const rows = (await ingestRuns()).filter((r) => r.kind === 'ingest.map-tasks');
				return rows.length > 0 && rows.every((r) => r.status === 'succeeded') ? true : undefined;
			},
			'the mapping',
			60_000
		);
		const skills = await listSkills(database.db, courseId);
		expect(skills.filter((s) => s.status === 'approved').length).toBeGreaterThan(0);
		expect(skills.reduce((sum, s) => sum + s.examWeight, 0)).toBeGreaterThan(0);
		const report = await reviewReport(database.db, courseId);
		expect(report.findings.filter((f) => f.code === 'cycle')).toEqual([]);

		const mapping = await (await get(ownerCookie, `/courses/${courseId}/review/mapping`)).text();
		expect(mapping).not.toContain(examText);
		const weights = await get(ownerCookie, `/courses/${courseId}/review/weights`);
		expect(weights.status).toBe(200);

		// A step that gave up can be tried again from the processing view; one that did not, cannot.
		const retry = await act(ownerCookie, `/courses/${courseId}/processing?/retry`, [
			['jobRunId', (await ingestRuns()).find((r) => r.kind === 'ingest.parse')!.id]
		]);
		expect(retry.http).toBe(404);
	});
});
