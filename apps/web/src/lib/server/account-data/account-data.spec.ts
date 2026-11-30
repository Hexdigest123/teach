import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isHttpError, isRedirect } from '@sveltejs/kit';
import {
	addCourseMember,
	createCourseWithOwner,
	recordAudit,
	requestAccountExport,
	schema
} from '@teach/db';
import { createFilesystemDriver, type StorageDriver } from '@teach/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STEP_UP_REQUIRED } from '#lib/step-up.ts';
import {
	createPerson,
	createTestAuth,
	requestCode,
	type TestAuth,
	type TestPerson
} from '../auth/testing.ts';
import { eventFor, thrownBy } from '../settings/testing.ts';
import {
	deleteAccountAction,
	downloadExport,
	handOverAction,
	loadAccountData,
	requestExportAction,
	type AccountDataDeps
} from './account-data.ts';

describe('the account data of a person', () => {
	let t: TestAuth;
	let directory: string;
	let storage: StorageDriver;
	let deps: AccountDataDeps;
	let enqueued: { exportId: string; userId: string }[];
	const failure = (result: unknown) => result as { status: number; data: Record<string, unknown> };

	beforeAll(async () => {
		t = await createTestAuth();
		directory = await mkdtemp(join(tmpdir(), 'teach-account-'));
		storage = createFilesystemDriver(directory);
		enqueued = [];
		deps = {
			db: t.database.db,
			storage,
			stepUp: t.stepUp,
			audit: (event, entry) => t.auditor.fromEvent(event, entry),
			auditAnonymous: (_event, entry) => recordAudit(t.database.db, { actorId: null, ...entry }),
			enqueueExport: (input) => {
				enqueued.push(input);
				return Promise.resolve();
			},
			endSessions: async (_event, userId) => {
				const { internalAdapter } = await t.auth.$context;
				await internalAdapter.deleteUserSessions(userId);
			}
		};
	});
	afterAll(async () => {
		await t.cleanup();
		await rm(directory, { recursive: true, force: true });
	});

	/** Confirms the session of the person with a code from the mail, as the dialog does. */
	async function confirm(person: TestPerson) {
		const event = await eventFor(t, { person });
		const code = await requestCode(t, person.email);
		expect(await t.stepUp.confirmWithCode(event, code)).toEqual({ ok: true });
	}

	const exportRow = async (
		userId: string,
		patch: { status: string; storageKey: string; bytes: number; expiresAt: Date }
	) => {
		const { export: row } = await requestAccountExport(t.database.db, userId);
		await t.database.pool.query(
			'update account_export set status = $2, storage_key = $3, bytes = $4, expires_at = $5 where id = $1',
			[row.id, patch.status, patch.storageKey, patch.bytes, patch.expiresAt]
		);
		return row.id;
	};

	describe('showing', () => {
		it('lists the exports and the blocking courses of the signed-in person only', async () => {
			const person = await createPerson(t);
			const other = await createPerson(t);
			await requestAccountExport(t.database.db, other.id);
			const course = await createCourseWithOwner(t.database.db, {
				ownerId: other.id,
				title: 'Not theirs'
			});
			await addCourseMember(t.database.db, course.id, person.id, 'learner');
			const mine = await createCourseWithOwner(t.database.db, {
				ownerId: person.id,
				title: 'Mine'
			});
			await addCourseMember(t.database.db, mine.id, other.id, 'learner');

			const data = await loadAccountData(deps, await eventFor(t, { person }));
			expect(data.exports).toEqual([]);
			expect(data.blocking.map((entry) => entry.id)).toEqual([mine.id]);
			expect(data.blocking[0]?.members.map((member) => member.id)).toEqual([other.id]);
			expect(JSON.stringify(data)).not.toContain(other.email);
		});

		it('is closed to someone who is not signed in', async () => {
			const thrown = await thrownBy(async () =>
				loadAccountData(deps, await eventFor(t, { person: null }))
			);
			expect(isRedirect(thrown) || (isHttpError(thrown) && thrown.status === 401)).toBe(true);
		});
	});

	describe('exporting', () => {
		it('asks for the step-up check and builds nothing until the person confirmed', async () => {
			const person = await createPerson(t);
			const before = enqueued.length;
			const thrown = await thrownBy(async () =>
				requestExportAction(deps, await eventFor(t, { person, form: {} }))
			);
			expect(thrown).toMatchObject({ status: 403, body: { code: STEP_UP_REQUIRED } });
			expect(enqueued).toHaveLength(before);

			await confirm(person);
			const result = await requestExportAction(deps, await eventFor(t, { person, form: {} }));
			expect(result).toEqual({ form: 'export', done: true });
			// A second click joins the first request.
			await requestExportAction(deps, await eventFor(t, { person, form: {} }));
			expect(enqueued.slice(before)).toHaveLength(1);
			expect(enqueued.at(-1)?.userId).toBe(person.id);
			const audit = await t.database.pool.query(
				'select 1 from audit_log where actor_id = $1 and action = $2',
				[person.id, 'account.export_request']
			);
			expect(audit.rowCount).toBe(1);
		});

		it('gives an export to its owner alone, and refuses another person, one that is not ready and one past its time alike', async () => {
			const owner = await createPerson(t);
			const other = await createPerson(t);
			const bytes = new TextEncoder().encode('PK-archive');
			const key = `exports/${owner.id}/ready.zip`;
			await storage.put(key, bytes);
			const future = new Date(Date.now() + 86_400_000);
			const ready = await exportRow(owner.id, {
				status: 'ready',
				storageKey: key,
				bytes: bytes.length,
				expiresAt: future
			});

			const asOwner = await downloadExport(deps, await eventFor(t, { person: owner }), ready);
			expect(asOwner.status).toBe(200);
			expect(asOwner.headers.get('content-type')).toBe('application/zip');
			expect(asOwner.headers.get('cache-control')).toBe('private, no-store');
			expect(new Uint8Array(await asOwner.arrayBuffer())).toEqual(bytes);

			const refused = async (person: TestPerson | null, id: string) => {
				const thrown = await thrownBy(async () =>
					downloadExport(deps, await eventFor(t, { person }), id)
				);
				return isHttpError(thrown) ? thrown.status : isRedirect(thrown) ? 'redirect' : 'served';
			};
			const unknownId = '019a0000-0000-7000-8000-000000000000';
			expect(await refused(other, ready)).toBe(404);
			expect(await refused(other, unknownId)).toBe(404);
			expect(await refused(owner, 'not-an-id')).toBe(404);
			expect(await refused(null, ready)).not.toBe('served');

			const pending = (await requestAccountExport(t.database.db, owner.id)).export.id;
			expect(await refused(owner, pending)).toBe(404);
			await t.database.pool.query("update account_export set status = 'failed' where id = $1", [
				pending
			]);
			const expired = await exportRow(owner.id, {
				status: 'ready',
				storageKey: key,
				bytes: bytes.length,
				expiresAt: new Date(Date.now() - 1000)
			});
			expect(await refused(owner, expired)).toBe(404);
		});
	});

	describe('handing a course over', () => {
		it('works only for the owner, only to a member of the course, and after the step-up check', async () => {
			const owner = await createPerson(t);
			const member = await createPerson(t);
			const stranger = await createPerson(t);
			const course = await createCourseWithOwner(t.database.db, {
				ownerId: owner.id,
				title: 'Shared'
			});
			await addCourseMember(t.database.db, course.id, member.id, 'learner');
			const form = (person: TestPerson, target: string) =>
				eventFor(t, { person, form: { course: course.id, member: target } });
			const ownerOf = async () =>
				(
					await t.database.pool.query<{ owner_id: string }>(
						'select owner_id from course where id = $1',
						[course.id]
					)
				).rows[0]?.owner_id;

			expect(
				await thrownBy(async () => handOverAction(deps, await form(owner, member.id)))
			).toMatchObject({ status: 403, body: { code: STEP_UP_REQUIRED } });

			await confirm(stranger);
			expect(failure(await handOverAction(deps, await form(stranger, stranger.id))).status).toBe(
				404
			);
			expect(failure(await handOverAction(deps, await form(stranger, member.id))).status).toBe(404);
			expect(await ownerOf()).toBe(owner.id);

			await confirm(owner);
			expect(failure(await handOverAction(deps, await form(owner, stranger.id))).status).toBe(404);
			expect(failure(await handOverAction(deps, await form(owner, owner.id))).status).toBe(404);
			expect(await ownerOf()).toBe(owner.id);
			expect(await handOverAction(deps, await form(owner, member.id))).toEqual({
				form: 'handover',
				done: true
			});
			expect(await ownerOf()).toBe(member.id);
		});
	});

	describe('deleting the account', () => {
		it('needs the typed address, stops while a shared course is owned, needs the step-up check, and takes only the person who asks', async () => {
			const person = await createPerson(t);
			const bystander = await createPerson(t);
			const course = await createCourseWithOwner(t.database.db, {
				ownerId: person.id,
				title: 'Own'
			});
			const sha = 'f'.repeat(64);
			const key = `courses/${course.id}/sources/${sha}/original.pdf`;
			await storage.put(key, new TextEncoder().encode('%PDF'));
			await t.database.db.insert(schema.sourceDocument).values({
				courseId: course.id,
				kind: 'lecture',
				filename: 'a.pdf',
				mime: 'application/pdf',
				bytes: 4,
				sha256: sha,
				storageKey: key,
				uploadedBy: person.id
			});
			await addCourseMember(t.database.db, course.id, bystander.id, 'learner');
			const exists = async (id: string) =>
				(await t.database.pool.query('select 1 from "user" where id = $1', [id])).rowCount === 1;
			const ask = async (email: string) =>
				deleteAccountAction(deps, await eventFor(t, { person, form: { email } }));

			// The wrong address does nothing, not even a step-up request.
			expect(failure(await ask('someone@else.org')).data).toMatchObject({
				form: 'delete',
				problem: 'confirmation'
			});
			// The right address stops at the shared course.
			expect(failure(await ask(person.email.toUpperCase())).data).toMatchObject({
				problem: 'blocked'
			});
			expect(await exists(person.id)).toBe(true);

			// Handed over: the course and its file go to the member.
			await confirm(person);
			await handOverAction(
				deps,
				await eventFor(t, { person, form: { course: course.id, member: bystander.id } })
			);
			// Someone who has not confirmed is asked to, and keeps their account.
			const unconfirmed = await createPerson(t);
			const again = await thrownBy(async () =>
				deleteAccountAction(
					deps,
					await eventFor(t, { person: unconfirmed, form: { email: unconfirmed.email } })
				)
			);
			expect(again).toMatchObject({ status: 403, body: { code: STEP_UP_REQUIRED } });
			expect(await exists(unconfirmed.id)).toBe(true);

			const thrown = await thrownBy(() => ask(person.email));
			expect(isRedirect(thrown)).toBe(true);
			expect(thrown).toMatchObject({ status: 303, location: '/sign-in' });
			expect(await exists(person.id)).toBe(false);
			expect(await exists(bystander.id)).toBe(true);
			// The course went to the member with its file; nothing of the person is left to remove.
			expect(await storage.size(key)).toBe(4);
			// The session is dead.
			expect(
				await t.auth.api.getSession({ headers: new Headers({ cookie: person.cookie }) })
			).toBeNull();
			const entry = await t.database.pool.query(
				"select actor_id, entity_id from audit_log where action = 'account.delete'"
			);
			expect(entry.rows).toHaveLength(1);
			const row = entry.rows[0] as { actor_id: string | null; entity_id: string };
			expect(row.actor_id).toBeNull();
			expect(row.entity_id).toMatch(/^deleted:[0-9a-f]{16}$/);
		});

		it('removes the files of the courses the person owned alone', async () => {
			const person = await createPerson(t);
			const course = await createCourseWithOwner(t.database.db, {
				ownerId: person.id,
				title: 'Alone'
			});
			const sha = 'a'.repeat(64);
			const key = `courses/${course.id}/sources/${sha}/original.pdf`;
			await storage.put(key, new TextEncoder().encode('%PDF'));
			await t.database.db.insert(schema.sourceDocument).values({
				courseId: course.id,
				kind: 'lecture',
				filename: 'a.pdf',
				mime: 'application/pdf',
				bytes: 4,
				sha256: sha,
				storageKey: key,
				uploadedBy: person.id
			});
			await confirm(person);
			const thrown = await thrownBy(async () =>
				deleteAccountAction(deps, await eventFor(t, { person, form: { email: person.email } }))
			);
			expect(isRedirect(thrown)).toBe(true);
			expect(await storage.size(key)).toBeNull();
			expect(
				(await t.database.pool.query('select 1 from course where id = $1', [course.id])).rowCount
			).toBe(0);
		});
	});
});
