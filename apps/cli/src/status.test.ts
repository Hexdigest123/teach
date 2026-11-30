import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, createInvitation } from '@teach/db';
import type { Mailer } from '@teach/mail';
import { createRedis } from './real-context';
import { createHarness, uniqueEmail, type Harness } from './testing';

describe('teach status', () => {
	let h: Harness;

	beforeAll(async () => {
		h = await createHarness();
	});
	afterAll(() => h.cleanup());

	it('reports every check as ok, with the counts, and exits with 0', async () => {
		await h.person({ role: 'admin' });
		await h.person();
		await createInvitation(
			h.db,
			{ email: uniqueEmail(), role: 'member' },
			{ id: null },
			new Date()
		);

		const { status, out, err } = await h.run(['status']);

		expect(err).toBe('');
		expect(status).toBe(0);
		expect(out).toMatch(/PostgreSQL\s+ok\s+reachable/);
		expect(out).toMatch(/Redis\s+ok\s+reachable/);
		expect(out).toMatch(/SMTP\s+ok\s+reachable at 127\.0\.0\.1:1025/);
		expect(out).toMatch(/Migrations\s+ok\s+\d+ applied, \d+ on disk/);
		expect(out).toMatch(/Accounts\s+ok\s+accounts 2, admins 1, pending invitations 1/);
		expect(out).toMatch(/Origin\s+ok\s+http:\/\/localhost:5173/);
		expect(out).toMatch(/Secret\s+ok\s+set, and not the published placeholder/);
		expect(out).toContain('Everything is in order.');
	});

	it('exits with 1 and names what failed when Redis cannot be reached', async () => {
		const { status, out } = await h.run(['status'], {
			services: { redis: () => createRedis('redis://127.0.0.1:1') }
		});
		expect(status).toBe(1);
		expect(out).toMatch(/Redis\s+FAILED/);
		expect(out).toMatch(/PostgreSQL\s+ok/);
		expect(out).toContain('1 of 7 checks failed.');
	});

	it('exits with 1 when the mail server refuses the connection', async () => {
		const refusing: Mailer = {
			send: () => Promise.reject(new Error('refused')),
			verify: () =>
				Promise.reject(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNECTION' })),
			close: () => {}
		};
		const { status, out } = await h.run(['status'], { services: { mailer: () => refusing } });
		expect(status).toBe(1);
		expect(out).toMatch(/SMTP\s+FAILED\s+ECONNECTION/);
	});

	it('exits with 1, and does not claim to know the rest, when the database cannot be reached', async () => {
		const dead = createDb('postgres://teach:nothing-recognisable@127.0.0.1:1/teach');
		try {
			const { status, out } = await h.run(['status'], { services: { db: () => dead.db } });
			expect(status).toBe(1);
			expect(out).toMatch(/PostgreSQL\s+FAILED/);
			expect(out).toMatch(/Migrations\s+FAILED\s+unknown/);
			expect(out).toMatch(/Accounts\s+FAILED\s+unknown/);
			expect(out).not.toContain('nothing-recognisable');
		} finally {
			await dead.close();
		}
	});

	it('exits with 1 when migrations are on disk that the database has not applied', async () => {
		const fresh = await createHarness({ migrate: false });
		try {
			const { status, out } = await fresh.run(['status']);
			expect(status).toBe(1);
			expect(out).toMatch(/Migrations\s+FAILED\s+Error: \d+ not applied \(0000_/);
			expect(out).toContain('teach db migrate');
		} finally {
			await fresh.cleanup();
		}
	});

	it('exits with 1 when the database holds migrations that this release does not know', async () => {
		const ahead = await createHarness();
		try {
			await ahead.database.pool.query(
				"insert into drizzle.__drizzle_migrations (hash, created_at) values ('from-a-newer-release', 9999999999999)"
			);
			const { status, out } = await ahead.run(['status']);
			expect(status).toBe(1);
			expect(out).toMatch(
				/Migrations\s+FAILED\s+Error: the database has \d+ migrations and this release knows \d+/
			);
		} finally {
			await ahead.cleanup();
		}
	});

	it('says that the secret is the published placeholder, on https as a failure and on http as a note, and never prints it', async () => {
		const placeholder = 'fake-secret-for-local-development-only-0123456789abcdef';
		const development = await h.run(['status'], { env: { BETTER_AUTH_SECRET: placeholder } });
		expect(development.status).toBe(0);
		expect(development.out).toMatch(/Secret\s+ok\s+the placeholder of \.env\.example/);
		expect(development.out).not.toContain(placeholder);

		const published = await h.run(['status'], {
			env: { BETTER_AUTH_SECRET: placeholder, ORIGIN: 'https://teach.example.org' }
		});
		expect(published.status).toBe(1);
		expect(published.out).toMatch(/Secret\s+FAILED\s+BETTER_AUTH_SECRET is the placeholder/);
		expect(published.out).not.toContain(placeholder);
		expect(published.err).not.toContain(placeholder);
	});

	it('names the variables that are missing and goes on with the checks it can make', async () => {
		const { status, out } = await h.run(['status'], {
			env: { ORIGIN: undefined, BETTER_AUTH_SECRET: undefined }
		});
		expect(status).toBe(1);
		expect(out).toMatch(/Origin\s+FAILED\s+ORIGIN is not set/);
		expect(out).toMatch(/Secret\s+FAILED\s+BETTER_AUTH_SECRET is not set/);
		expect(out).toMatch(/PostgreSQL\s+ok/);
	});
});
