import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { acceptInvitation, createAttempt, createInvitation, schema, type Db } from '@teach/db';
import { seedM2Course } from '@teach/db/seeds';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { createMailer, unsubscribeKey } from '@teach/mail';
import { extractCode, extractLink, waitForMessage } from '@teach/mail/testing';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runReminderSweep, type ReminderDeps } from './handlers/reminder';
import { deleteKeys, testRedisUrl, waitFor } from './testing/support';

// M10 integration test. Two people share a course through the real web app and Mailpit: the owner
// invites the second by mail, the second accepts and studies, cannot reach the owner's data, gets
// the daily reminder once however often the sweep runs, and none after unsubscribing.
//
// Needs the Compose stack (PostgreSQL, Redis, Mailpit). Redis database 10: the counters that limit
// code requests per address are cleared at the start, because every run asks for three codes.
// Mails are found by recipient (addresses made for this run), subject and time; none is deleted.

const port = Number(process.env.E2E_PORT ?? 4126);
const origin = `http://localhost:${port}`;
const webDirectory = fileURLToPath(new URL('../../web', import.meta.url));
const redisUrl = testRedisUrl();
const mailpit = process.env.MAILPIT_URL ?? 'http://localhost:8025';

let database: TestDatabase;
let db: Db;
let server: ChildProcess | undefined;
let redis: Redis;
let courseId: string;
let itemIds: string[];
const people: Record<
	'owner' | 'guest' | 'stranger',
	{ id: string; email: string; cookie: string }
> = {
	owner: { id: '', email: `owner.${crypto.randomUUID()}@example.test`, cookie: '' },
	guest: { id: '', email: `guest.${crypto.randomUUID()}@example.test`, cookie: '' },
	stranger: { id: '', email: `stranger.${crypto.randomUUID()}@example.test`, cookie: '' }
};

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
		await waitForMessage(email, { since, subject: /sign-in code|Anmeldecode/i })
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

/** Sends a form to an action of the app the way the browser's enhanced forms do. */
async function submit(
	cookie: string,
	path: string,
	fields: Record<string, string> = {}
): Promise<{ type: string; status?: number; location?: string }> {
	const response = await fetch(`${origin}${path}`, {
		method: 'POST',
		headers: {
			origin,
			cookie,
			accept: 'application/json',
			'x-sveltekit-action': 'true',
			'content-type': 'application/x-www-form-urlencoded'
		},
		body: new URLSearchParams(fields).toString()
	});
	return (await response.json()) as { type: string; status?: number; location?: string };
}

const page = (cookie: string, path: string) =>
	fetch(`${origin}${path}`, { headers: { cookie }, redirect: 'manual' });

/** How many mails with this subject word the address has received. */
async function mailsAbout(address: string, word: string): Promise<number> {
	const query = encodeURIComponent(`to:${address} subject:${word}`);
	const response = await fetch(`${mailpit}/api/v1/search?query=${query}`);
	return ((await response.json()) as { messages_count: number }).messages_count;
}

async function person(email: string, name: string): Promise<string> {
	const now = new Date();
	const { token } = await createInvitation(db, { email, role: 'member' }, { id: null }, now);
	const accepted = await acceptInvitation(db, token, now, { name });
	return accepted.user.id;
}

beforeAll(async () => {
	database = await createTestDatabase();
	db = database.db;
	redis = new Redis(redisUrl);
	await deleteKeys(redis, 'auth:ip:*', 'auth:code-address:*');
	people.owner.id = await person(people.owner.email, 'Olga Owner');
	people.guest.id = await person(people.guest.email, 'Gwen Guest');
	people.stranger.id = await person(people.stranger.email, 'Sam Stranger');
	const seeded = await seedM2Course(db, people.owner.id);
	courseId = seeded.course.id;
	itemIds = seeded.itemIds;

	server = spawn('bunx', ['vite', 'dev', '--port', String(port), '--strictPort'], {
		cwd: webDirectory,
		env: {
			...process.env,
			DATABASE_URL: database.url,
			REDIS_URL: redisUrl,
			ORIGIN: origin,
			ADMIN_EMAIL: ''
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
	for (const entry of Object.values(people)) entry.cookie = await signIn(entry.email);
});

afterAll(async () => {
	server?.kill('SIGTERM');
	if (redis !== undefined) {
		for (const entry of Object.values(people)) {
			const index = `auth:active-sessions-${entry.id}`;
			const sessions = JSON.parse((await redis.get(index)) ?? '[]') as { token: string }[];
			await redis.unlink(index, ...sessions.map((session) => `auth:${session.token}`));
		}
		redis.disconnect();
	}
	await database?.drop();
});

describe('sharing a course, from the invitation to the unsubscribe link', () => {
	it('invites by mail, accepts, studies, keeps the owner’s data apart, reminds once and stops', async () => {
		const { owner, guest, stranger } = people;

		// The guest is no member: the course is not there for them.
		expect((await page(guest.cookie, `/courses/${courseId}`)).status).toBe(404);

		// The owner invites the guest; the mail goes through Mailpit.
		const since = new Date(Date.now() - 1000);
		const invited = await submit(owner.cookie, `/courses/${courseId}/members?/invite`, {
			email: guest.email,
			role: 'learner',
			locale: 'en'
		});
		expect(invited.type).toBe('success');
		const invitation = await waitForMessage(guest.email, {
			since,
			subject: /invited you to the course/
		});
		expect(invitation.subject).toContain('Olga Owner');
		const link = extractLink(invitation, { startsWith: `${origin}/courses/join/` });

		// Someone else with the link gets nothing, and no membership.
		const asStranger = await page(stranger.cookie, new URL(link).pathname);
		expect(asStranger.status).toBe(200);
		expect(await asStranger.text()).toContain('anderen Konto');
		expect((await submit(stranger.cookie, new URL(link).pathname)).type).not.toBe('redirect');
		expect((await page(stranger.cookie, `/courses/${courseId}`)).status).toBe(404);

		// The guest accepts, once.
		const opened = await page(guest.cookie, new URL(link).pathname);
		expect(opened.status).toBe(200);
		const openedText = await opened.text();
		expect(openedText).toContain('Fundamentals check');
		expect(openedText).not.toContain('anderen Konto');
		const accepted = await submit(guest.cookie, new URL(link).pathname);
		expect(accepted).toMatchObject({ type: 'redirect', location: `/courses/${courseId}` });
		expect((await submit(guest.cookie, new URL(link).pathname)).type).not.toBe('redirect');

		// The guest studies: their own session opens.
		expect((await page(guest.cookie, `/courses/${courseId}`)).status).toBe(200);
		expect((await page(guest.cookie, `/courses/${courseId}/study`)).status).toBe(200);
		expect((await submit(guest.cookie, `/courses/${courseId}/study?/start`)).type).toBe('redirect');

		// The owner's attempt is the owner's alone.
		const attempt = await createAttempt(db, {
			userId: owner.id,
			courseId,
			itemId: itemIds[0]!,
			mode: 'practice',
			answer: { schema_version: 1, value: '42' },
			modality: 'text'
		});
		expect(
			(await page(owner.cookie, `/courses/${courseId}/study/attempt/${attempt.id}`)).status
		).toBe(200);
		expect(
			(await page(guest.cookie, `/courses/${courseId}/study/attempt/${attempt.id}`)).status
		).toBe(404);
		expect(
			(await page(stranger.cookie, `/courses/${courseId}/study/attempt/${attempt.id}`)).status
		).toBe(404);
		// A learner builds nothing and sees no statistics, nobody to invite, and not the owner's address.
		expect((await page(guest.cookie, `/courses/${courseId}/statistics`)).status).toBe(403);
		expect((await page(guest.cookie, `/courses/${courseId}/sources`)).status).toBe(403);
		const members = await page(guest.cookie, `/courses/${courseId}/members`);
		expect(members.status).toBe(200);
		expect(await members.text()).not.toContain(owner.email);
		const sneaky = await submit(guest.cookie, `/courses/${courseId}/members?/invite`, {
			email: stranger.email,
			role: 'learner',
			locale: 'en'
		});
		expect(sneaky.type).toBe('error');
		expect(await mailsAbout(stranger.email, 'invited')).toBe(0);
		// The board shows the guest nothing while they have not joined.
		const board = await (await page(guest.cookie, `/courses/${courseId}/board`)).text();
		expect(board).not.toContain('Olga Owner');

		// A skill of the guest is due, and the reminder time of the day has come (UTC, the default zone).
		const [skill] = await db.select().from(schema.skill);
		await db.insert(schema.skillState).values({
			userId: guest.id,
			skillId: skill!.id,
			courseId,
			status: 'consolidating',
			dueAt: new Date('2026-11-30T09:00:00Z'),
			counters: { schema_version: 1 } as never,
			policyVersion: 1
		});
		const deps: ReminderDeps = {
			db,
			mailer: createMailer({
				host: process.env.SMTP_HOST ?? 'localhost',
				port: Number(process.env.SMTP_PORT ?? 1025),
				secure: false,
				from: 'teach@example.test'
			}),
			origin,
			unsubscribeKey: unsubscribeKey(process.env.BETTER_AUTH_SECRET ?? '')
		};
		const remindedAt = new Date('2026-12-01T18:30:00Z');
		const before = new Date(Date.now() - 1000);
		await runReminderSweep(deps, remindedAt);
		await runReminderSweep(deps, new Date(remindedAt.getTime() + 15 * 60_000));
		const reminder = await waitForMessage(guest.email, { since: before, subject: /is due|fällig/ });
		expect(await mailsAbout(guest.email, 'minut')).toBe(1);
		expect(`${reminder.subject}\n${reminder.text}`.toLowerCase()).not.toMatch(/streak|serie/);
		// Nothing for the owner, who has nothing due.
		expect(await mailsAbout(owner.email, 'minut')).toBe(0);

		// The link of the mail stops them.
		const unsubscribeLink = extractLink(reminder, { startsWith: `${origin}/unsubscribe/` });
		const path = new URL(unsubscribeLink).pathname;
		const confirm = await fetch(`${origin}${path}`);
		expect(confirm.status).toBe(200);
		expect((await submit('', path)).type).toBe('success');
		for (const day of [2, 3]) {
			await runReminderSweep(deps, new Date(remindedAt.getTime() + day * 24 * 3_600_000));
		}
		expect(await mailsAbout(guest.email, 'minut')).toBe(1);
		// A made-up link does nothing.
		expect((await submit('', `/unsubscribe/${owner.id}.${'0'.repeat(64)}`)).type).not.toBe(
			'success'
		);
	});
});
