import { randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, ping } from './client';
import { migrationStatus, migrationsFolder, runMigrations } from './migrate';
import { recordAudit } from './queries/audit';
import { getLatestPolicy, insertPolicy } from './queries/policy';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

/** The name of the constraint a failed statement violated, if any. */
function violatedConstraint(error: unknown): string | undefined {
	for (let current = error; current instanceof Error; current = current.cause) {
		if ('constraint' in current && typeof current.constraint === 'string') {
			return current.constraint;
		}
	}
	return undefined;
}

async function constraintViolatedBy(statement: Promise<unknown>): Promise<string | undefined> {
	try {
		await statement;
	} catch (error) {
		return violatedConstraint(error);
	}
	throw new Error('expected the statement to fail');
}

describe('migrations', () => {
	let empty: TestDatabase;

	beforeAll(async () => {
		empty = await createTestDatabase({ migrate: false });
	});
	afterAll(() => empty.drop());

	async function publicTables(): Promise<string[]> {
		const result = await empty.db.execute<{ table_name: string }>(
			sql`select table_name from information_schema.tables where table_schema = 'public' order by table_name`
		);
		return result.rows.map((row) => row.table_name);
	}

	it('run on an empty database', async () => {
		expect(await publicTables()).toEqual([]);
		await runMigrations(empty.db);
		expect(await publicTables()).toEqual([
			'account',
			'account_export',
			'attempt',
			'attempt_asset',
			'audit_log',
			'badge_award',
			'board_membership',
			'budget',
			'course',
			'course_invitation',
			'course_member',
			'document_draft',
			'enrollment',
			'feedback',
			'formal_statement',
			'game_state',
			'invitation',
			'item',
			'item_exposure',
			'item_flag',
			'item_skill',
			'item_template',
			'job_run',
			'lean_golden_run',
			'lease',
			'llm_call',
			'llm_request',
			'misconception',
			'mock_exam',
			'mock_exam_part',
			'mock_sitting',
			'mock_sitting_answer',
			'model_slot',
			'notification_settings',
			'passkey',
			'path_pass',
			'policy',
			'proof_assessment',
			'reminder_log',
			'review_log',
			'session',
			'skill',
			'skill_edge',
			'skill_state',
			'source_chunk',
			'source_document',
			'source_page',
			'source_task',
			'source_task_skill',
			'study_session',
			'template_bulk_review',
			'template_skill',
			'unit',
			'unit_skill',
			'user',
			'verdict',
			'verification',
			'xp_event'
		]);
	});

	it('change nothing when applied a second time', async () => {
		const applied = () =>
			empty.db.execute<{ count: number }>(
				sql`select count(*)::int as count from drizzle.__drizzle_migrations`
			);
		const before = (await applied()).rows[0]?.count;
		await runMigrations(empty.db);
		expect((await applied()).rows[0]?.count).toBe(before);
		expect(before).toBeGreaterThan(0);
	});

	it('cover every change to the schema in code', async () => {
		const snapshots = readdirSync(join(migrationsFolder, 'meta'))
			.filter((name) => name.endsWith('_snapshot.json'))
			.sort();
		const latest = snapshots.at(-1);
		if (latest === undefined) throw new Error('no migration snapshot found');
		// drizzle-kit's snapshot types need packages it does not install, so they
		// do not resolve. The snapshots are opaque here anyway.
		const previous = JSON.parse(readFileSync(join(migrationsFolder, 'meta', latest), 'utf8')) as {
			id: string;
		};
		const current: unknown = generateDrizzleJson(schema, previous.id);
		// Statements here mean a schema change without `bun run generate`.
		expect(await generateMigration(previous, current)).toEqual([]);
	});
});

describe('tables', () => {
	let database: TestDatabase;

	beforeAll(async () => {
		database = await createTestDatabase();
	});
	afterAll(() => database.drop());

	it('answers a ping', async () => {
		await expect(ping(database.db)).resolves.toBeUndefined();
	});

	describe('policy', () => {
		it('returns the highest version as the latest', async () => {
			// Versions 1 and 2 are seeded by migrations.
			expect((await getLatestPolicy(database.db))?.version).toBe(2);
			await insertPolicy(database.db, { version: 3, params: { schema_version: 1 } });
			await insertPolicy(database.db, {
				version: 4,
				params: { schema_version: 1, mastery_checks: 3 },
				note: 'second'
			});

			const latest = await getLatestPolicy(database.db);
			expect(latest).toMatchObject({
				version: 4,
				params: { schema_version: 1, mastery_checks: 3 },
				note: 'second'
			});
			expect(latest?.createdAt).toBeInstanceOf(Date);
		});

		it('refuses a second row for an existing version', async () => {
			const insert = insertPolicy(database.db, { version: 1, params: { schema_version: 2 } });
			expect(await constraintViolatedBy(insert)).toBe('policy_pkey');
		});

		it('refuses a version below 1', async () => {
			const insert = insertPolicy(database.db, { version: 0, params: { schema_version: 1 } });
			expect(await constraintViolatedBy(insert)).toBe('policy_version_positive');
		});

		it.each([
			['no schema_version', '{}'],
			['a schema_version that is not a number', '{"schema_version": "1"}'],
			['a payload that is not an object', '[]']
		])('refuses params with %s', async (_, params) => {
			const insert = database.db.execute(
				sql`insert into policy (version, params) values (4, ${params}::jsonb)`
			);
			expect(await constraintViolatedBy(insert)).toBe('policy_params_schema_version');
		});
	});

	describe('audit_log', () => {
		it('appends an entry with a time-ordered id and a timestamp', async () => {
			const started = Date.now();
			await recordAudit(database.db, {
				actorId: null,
				action: 'policy.create',
				entityType: 'policy',
				entityId: '1',
				detail: { note: 'first' }
			});

			const rows = await database.db.select().from(schema.auditLog);
			expect(rows).toHaveLength(1);
			expect(rows[0]).toMatchObject({
				actorId: null,
				action: 'policy.create',
				entityType: 'policy',
				entityId: '1',
				detail: { schema_version: 1, note: 'first' },
				ipHash: null
			});
			// The third group of a version 7 UUID starts with 7.
			expect(rows[0]?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
			expect(Math.abs((rows[0]?.createdAt.getTime() ?? 0) - started)).toBeLessThan(60_000);
		});

		it('takes part in a transaction', async () => {
			const rollback = new Error('rollback');
			const transaction = database.db.transaction(async (tx) => {
				await recordAudit(tx, { actorId: null, action: 'test.rolled_back' });
				throw rollback;
			});
			await expect(transaction).rejects.toBe(rollback);

			const rows = await database.db.select().from(schema.auditLog);
			expect(rows.map((row) => row.action)).not.toContain('test.rolled_back');
		});

		it('refuses a detail without a numeric schema_version', async () => {
			const insert = database.db.execute(
				sql`insert into audit_log (action, detail) values ('test.raw', '{}')`
			);
			expect(await constraintViolatedBy(insert)).toBe('audit_log_detail_schema_version');
		});
	});
});

describe('identity tables', () => {
	let database: TestDatabase;

	beforeAll(async () => {
		database = await createTestDatabase();
	});
	afterAll(() => database.drop());

	let counter = 0;
	const uniqueEmail = () => `person${++counter}@example.org`;
	const hash = () => randomBytes(32).toString('hex');

	async function addUser(values: Partial<typeof schema.user.$inferInsert> = {}) {
		const [row] = await database.db
			.insert(schema.user)
			.values({ name: '', email: uniqueEmail(), emailVerified: true, ...values })
			.returning();
		if (!row) throw new Error('the user was not inserted');
		return row;
	}

	function newInvitation(
		values: Partial<typeof schema.invitation.$inferInsert> = {}
	): typeof schema.invitation.$inferInsert {
		return {
			email: uniqueEmail(),
			role: 'member',
			tokenHash: hash(),
			expiresAt: new Date(Date.now() + 86_400_000),
			...values
		};
	}

	describe('user', () => {
		it('starts as a member who reads German and lives in UTC, with a time-ordered id', async () => {
			const row = await addUser({ name: 'Ada' });
			expect(row).toMatchObject({ role: 'member', locale: 'de', timeZone: 'UTC' });
			expect(row.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
			expect(row.createdAt).toBeInstanceOf(Date);
		});

		it('renews updated_at when Drizzle updates the row', async () => {
			const row = await addUser();
			await new Promise((resolve) => setTimeout(resolve, 5));
			await database.db
				.update(schema.user)
				.set({ name: 'Grace' })
				.where(eq(schema.user.id, row.id));
			const [after] = await database.db
				.select()
				.from(schema.user)
				.where(eq(schema.user.id, row.id));
			expect(after?.updatedAt.getTime()).toBeGreaterThan(row.updatedAt.getTime());
		});

		// Written as SQL: the column types of the schema would not let these values through.
		it.each<[string, { email?: string; role?: string; locale?: string }, string]>([
			['a role that does not exist', { role: 'owner' }, 'user_role'],
			['a language that is not offered', { locale: 'fr' }, 'user_locale'],
			['an address in mixed case', { email: 'Mixed@Example.org' }, 'user_email_lowercase']
		])('refuses %s', async (_, values, constraint) => {
			const insert = database.db.execute(
				sql`insert into "user" (name, email, role, locale) values ('', ${values.email ?? uniqueEmail()}, ${values.role ?? 'member'}, ${values.locale ?? 'de'})`
			);
			expect(await constraintViolatedBy(insert)).toBe(constraint);
		});

		it('refuses a second account for an address', async () => {
			const row = await addUser();
			expect(await constraintViolatedBy(addUser({ email: row.email }))).toBe('user_email_unique');
		});
	});

	describe('invitation', () => {
		it('stores what the data model lists, with a time-ordered id', async () => {
			const admin = await addUser({ role: 'admin' });
			const values = newInvitation({ invitedBy: admin.id });
			const [row] = await database.db.insert(schema.invitation).values(values).returning();
			expect(row).toMatchObject({
				email: values.email,
				role: 'member',
				tokenHash: values.tokenHash,
				invitedBy: admin.id,
				acceptedAt: null,
				revokedAt: null,
				courseId: null,
				courseRole: null
			});
			expect(row?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
		});

		it.each([
			[
				'an address that is not normalised',
				{ email: ' Ada@Example.org' },
				'invitation_email_normalised'
			],
			['a role that does not exist', { role: 'owner' as never }, 'invitation_role'],
			[
				'a course role that does not exist',
				{ courseId: randomUUID(), courseRole: 'owner' as never },
				'invitation_course_role'
			],
			['a course without a course role', { courseId: randomUUID() }, 'invitation_course'],
			['a course role without a course', { courseRole: 'learner' as const }, 'invitation_course'],
			[
				'an invitation that is accepted and revoked',
				{ acceptedAt: new Date(), revokedAt: new Date() },
				'invitation_closed_once'
			]
		])('refuses %s', async (_, values, constraint) => {
			const insert = database.db.insert(schema.invitation).values(newInvitation(values));
			expect(await constraintViolatedBy(insert)).toBe(constraint);
		});

		it('accepts a course together with a course role', async () => {
			const insert = database.db
				.insert(schema.invitation)
				.values(newInvitation({ courseId: randomUUID(), courseRole: 'learner' }));
			await expect(insert).resolves.toBeDefined();
		});

		it('refuses a token hash that is stored already', async () => {
			const first = newInvitation();
			await database.db.insert(schema.invitation).values(first);
			const insert = database.db
				.insert(schema.invitation)
				.values(newInvitation({ tokenHash: first.tokenHash }));
			expect(await constraintViolatedBy(insert)).toBe('invitation_token_hash_unique');
		});

		it('allows one pending invitation per address, and another once it is closed', async () => {
			const email = uniqueEmail();
			const [first] = await database.db
				.insert(schema.invitation)
				.values(newInvitation({ email }))
				.returning();
			const second = database.db.insert(schema.invitation).values(newInvitation({ email }));
			expect(await constraintViolatedBy(second)).toBe('invitation_pending_email_idx');

			await database.db
				.update(schema.invitation)
				.set({ revokedAt: new Date() })
				.where(eq(schema.invitation.id, first?.id ?? ''));
			await expect(
				database.db.insert(schema.invitation).values(newInvitation({ email }))
			).resolves.toBeDefined();
		});

		it('keeps the invitation when the inviting admin is deleted', async () => {
			const admin = await addUser({ role: 'admin' });
			const [row] = await database.db
				.insert(schema.invitation)
				.values(newInvitation({ invitedBy: admin.id }))
				.returning();
			await database.db.delete(schema.user).where(eq(schema.user.id, admin.id));
			const [after] = await database.db
				.select()
				.from(schema.invitation)
				.where(eq(schema.invitation.id, row?.id ?? ''));
			expect(after?.invitedBy).toBeNull();
		});
	});

	describe('audit_log', () => {
		it('refers to an existing user as the actor', async () => {
			const insert = database.db.insert(schema.auditLog).values({
				actorId: randomUUID(),
				action: 'test.unknown_actor',
				detail: { schema_version: 1 }
			});
			expect(await constraintViolatedBy(insert)).toBe('audit_log_actor_id_user_id_fk');
		});

		it('keeps an entry, without its actor, when the user is deleted', async () => {
			const person = await addUser();
			await recordAudit(database.db, { actorId: person.id, action: 'test.actor_deleted' });
			await database.db.delete(schema.user).where(eq(schema.user.id, person.id));
			const rows = await database.db
				.select()
				.from(schema.auditLog)
				.where(eq(schema.auditLog.action, 'test.actor_deleted'));
			expect(rows).toHaveLength(1);
			expect(rows[0]?.actorId).toBeNull();
		});
	});

	describe('tables of Better Auth', () => {
		it("delete a user's sessions, accounts and passkeys with the user", async () => {
			const person = await addUser();
			await database.db.insert(schema.session).values({
				token: hash(),
				userId: person.id,
				expiresAt: new Date(Date.now() + 1_000)
			});
			await database.db
				.insert(schema.account)
				.values({ accountId: person.id, providerId: 'test', userId: person.id });
			await database.db.insert(schema.passkey).values({
				publicKey: 'key',
				userId: person.id,
				credentialID: hash(),
				counter: 0,
				deviceType: 'singleDevice',
				backedUp: false
			});

			await database.db.delete(schema.user).where(eq(schema.user.id, person.id));
			for (const table of [schema.session, schema.account, schema.passkey]) {
				const rows = await database.db.select().from(table).where(eq(table.userId, person.id));
				expect(rows).toEqual([]);
			}
		});

		it('keep one row per verification identifier', async () => {
			const identifier = `sign-in-otp-${uniqueEmail()}`;
			const row = { identifier, value: 'x', expiresAt: new Date(Date.now() + 1_000) };
			await database.db.insert(schema.verification).values(row);
			const again = database.db.insert(schema.verification).values(row);
			expect(await constraintViolatedBy(again)).toBe('verification_identifier_idx');
		});

		it('keep one passkey per credential id', async () => {
			const person = await addUser();
			const credentialID = hash();
			const row = {
				publicKey: 'key',
				userId: person.id,
				credentialID,
				counter: 0,
				deviceType: 'singleDevice',
				backedUp: false
			};
			await database.db.insert(schema.passkey).values(row);
			const again = database.db.insert(schema.passkey).values(row);
			expect(await constraintViolatedBy(again)).toBe('passkey_credential_id_idx');
		});
	});
});

/** The PostgreSQL error code and message a failed statement ended with. */
async function databaseError(
	statement: Promise<unknown>
): Promise<{ code: string; message: string }> {
	try {
		await statement;
	} catch (error) {
		for (let current = error; current instanceof Error; current = current.cause) {
			if ('code' in current && typeof current.code === 'string') {
				return { code: current.code, message: current.message };
			}
		}
		throw error;
	}
	throw new Error('expected the statement to fail');
}

/** Expects a trigger of audit_log to refuse the statement: the error code is restrict_violation. */
async function expectRefusal(statement: Promise<unknown>, reason = 'append-only'): Promise<void> {
	const error = await databaseError(statement);
	expect(error.code).toBe('23001');
	expect(error.message).toContain(reason);
}

// The triggers are not part of drizzle-kit's snapshot, so these tests are what keeps them.
describe('audit_log is append-only', () => {
	let database: TestDatabase;

	beforeAll(async () => {
		database = await createTestDatabase();
	});
	afterAll(() => database.drop());

	let counter = 0;

	async function addUser() {
		const [row] = await database.db
			.insert(schema.user)
			.values({ name: '', email: `person${++counter}@example.org`, emailVerified: true })
			.returning();
		if (!row) throw new Error('the user was not inserted');
		return row;
	}

	async function addEntry(actorId: string | null = null) {
		const action = `test.append_only.${++counter}`;
		await recordAudit(database.db, {
			actorId,
			action,
			entityType: 'user',
			entityId: String(counter),
			detail: { note: 'kept' },
			ipHash: 'hash'
		});
		const [row] = await database.db
			.select()
			.from(schema.auditLog)
			.where(eq(schema.auditLog.action, action));
		if (!row) throw new Error('the entry was not written');
		return row;
	}

	async function entry(id: string) {
		const [row] = await database.db
			.select()
			.from(schema.auditLog)
			.where(eq(schema.auditLog.id, id));
		return row;
	}

	/** Runs the statement in a transaction that allows deletes, as the retention job will. */
	async function withRetention<T>(run: (tx: typeof database.db) => Promise<T>): Promise<T> {
		return database.db.transaction(async (tx) => {
			await tx.execute(sql`select set_config('teach.audit_retention', 'on', true)`);
			return run(tx);
		});
	}

	describe('inserts', () => {
		it('are not affected', async () => {
			const person = await addUser();
			const written = [await addEntry(null), await addEntry(person.id)];
			expect(written.map((row) => row.actorId)).toEqual([null, person.id]);

			await database.db.transaction(async (tx) => {
				for (let index = 0; index < 5; index += 1) {
					await recordAudit(tx, { actorId: person.id, action: `test.append_only.batch.${index}` });
				}
			});
			const batch = await database.db
				.select()
				.from(schema.auditLog)
				.where(eq(schema.auditLog.actorId, person.id));
			expect(batch.length).toBeGreaterThanOrEqual(6);
		});
	});

	describe('updates', () => {
		const changes: [string, (other: string) => ReturnType<typeof sql>][] = [
			['the action', () => sql`action = 'test.changed'`],
			['the type of the entity', () => sql`entity_type = 'changed'`],
			['the id of the entity', () => sql`entity_id = 'changed'`],
			['the detail', () => sql`detail = '{"schema_version": 1, "note": "changed"}'::jsonb`],
			['the hash of the address', () => sql`ip_hash = 'changed'`],
			['the time', () => sql`created_at = created_at + interval '1 day'`],
			['the id', () => sql`id = uuidv7()`],
			['the actor, to another account', (other) => sql`actor_id = ${other}`],
			['the actor, to nobody, by hand', () => sql`actor_id = null`],
			['the actor, to nobody, and the action', () => sql`actor_id = null, action = 'test.changed'`]
		];

		it.each(changes)('refuse a change of %s and leave the entry as it was', async (_, change) => {
			const person = await addUser();
			const other = await addUser();
			const before = await addEntry(person.id);

			const update = database.db.execute(
				sql`update audit_log set ${change(other.id)} where id = ${before.id}`
			);
			await expectRefusal(update);
			expect(await entry(before.id)).toEqual(before);
		});

		it('refuse a change made through the query builder', async () => {
			const before = await addEntry(null);
			const update = database.db
				.update(schema.auditLog)
				.set({ action: 'test.changed' })
				.where(eq(schema.auditLog.id, before.id));
			await expectRefusal(update);
			expect(await entry(before.id)).toEqual(before);
		});

		it('refuse a change in a transaction that allows deletes', async () => {
			const before = await addEntry(null);
			const update = withRetention((tx) =>
				tx
					.update(schema.auditLog)
					.set({ action: 'test.changed' })
					.where(eq(schema.auditLog.id, before.id))
			);
			await expectRefusal(update);
			expect(await entry(before.id)).toEqual(before);
		});

		it('refuse one change of many and keep every entry', async () => {
			const first = await addEntry(null);
			const second = await addEntry(null);
			const update = database.db.execute(
				sql`update audit_log set ip_hash = 'changed' where id in (${first.id}, ${second.id})`
			);
			await expectRefusal(update);
			expect([await entry(first.id), await entry(second.id)]).toEqual([first, second]);
		});
	});

	describe('the deletion of an account', () => {
		it('still anonymises its entries, and changes nothing else in them', async () => {
			const person = await addUser();
			const other = await addUser();
			const mine = [await addEntry(person.id), await addEntry(person.id)];
			const theirs = await addEntry(other.id);
			const system = await addEntry(null);

			await database.db.delete(schema.user).where(eq(schema.user.id, person.id));

			for (const before of mine) {
				expect(await entry(before.id)).toEqual({ ...before, actorId: null });
			}
			expect(await entry(theirs.id)).toEqual(theirs);
			expect(await entry(system.id)).toEqual(system);
		});

		it('works for an account with a great many entries', async () => {
			const person = await addUser();
			await database.db.insert(schema.auditLog).values(
				Array.from({ length: 200 }, (_, index) => ({
					actorId: person.id,
					action: `test.append_only.many.${index}`,
					detail: { schema_version: 1 }
				}))
			);
			await database.db.delete(schema.user).where(eq(schema.user.id, person.id));
			const left = await database.db
				.select()
				.from(schema.auditLog)
				.where(eq(schema.auditLog.actorId, person.id));
			expect(left).toEqual([]);
		});

		it('does not let another trigger use the way in to change more than the actor', async () => {
			const person = await addUser();
			const before = await addEntry(person.id);
			await database.db.execute(sql`
				create function test_tamper() returns trigger language plpgsql as $$
				begin
					update audit_log set actor_id = null, action = 'test.tampered' where actor_id = old.id;
					return old;
				end;
				$$`);
			await database.db.execute(
				sql`create trigger test_tamper before delete on "user" for each row execute function test_tamper()`
			);
			try {
				const deletion = database.db.delete(schema.user).where(eq(schema.user.id, person.id));
				await expectRefusal(deletion);
				expect(await entry(before.id)).toEqual(before);
			} finally {
				await database.db.execute(sql`drop trigger test_tamper on "user"`);
				await database.db.execute(sql`drop function test_tamper()`);
			}
		});
	});

	describe('deletes', () => {
		it('are refused, and leave the entry', async () => {
			const before = await addEntry(null);
			const deletion = database.db.delete(schema.auditLog).where(eq(schema.auditLog.id, before.id));
			await expectRefusal(deletion);
			expect(await entry(before.id)).toEqual(before);
		});

		it('are refused as SQL, for every entry at once', async () => {
			const before = await addEntry(null);
			await expectRefusal(database.db.execute(sql`delete from audit_log`));
			expect(await entry(before.id)).toEqual(before);
		});

		it('are allowed in a transaction that has set teach.audit_retention to on', async () => {
			const before = await addEntry(null);
			await withRetention((tx) =>
				tx.delete(schema.auditLog).where(eq(schema.auditLog.id, before.id))
			);
			expect(await entry(before.id)).toBeUndefined();
		});

		it('are refused again once that transaction has ended', async () => {
			const first = await addEntry(null);
			const second = await addEntry(null);
			await withRetention((tx) =>
				tx.delete(schema.auditLog).where(eq(schema.auditLog.id, first.id))
			);

			const deletion = database.db.delete(schema.auditLog).where(eq(schema.auditLog.id, second.id));
			await expectRefusal(deletion);
			expect(await entry(second.id)).toEqual(second);
		});

		it('are refused for another connection while one transaction has allowed them', async () => {
			const before = await addEntry(null);
			const other = createDb(database.url);
			try {
				await withRetention(async () => {
					const deletion = other.db
						.delete(schema.auditLog)
						.where(eq(schema.auditLog.id, before.id));
					await expectRefusal(deletion);
				});
			} finally {
				await other.close();
			}
			expect(await entry(before.id)).toEqual(before);
		});

		it.each(['off', 'true', '1', 'ON', ''])(
			'are refused when teach.audit_retention is %j',
			async (value) => {
				const before = await addEntry(null);
				const deletion = database.db.transaction(async (tx) => {
					await tx.execute(sql`select set_config('teach.audit_retention', ${value}, true)`);
					await tx.delete(schema.auditLog).where(eq(schema.auditLog.id, before.id));
				});
				await expectRefusal(deletion);
				expect(await entry(before.id)).toEqual(before);
			}
		);
	});

	describe('truncate', () => {
		it('is refused', async () => {
			const before = await addEntry(null);
			await expectRefusal(database.db.execute(sql`truncate audit_log`), 'cannot be emptied');
			expect(await entry(before.id)).toEqual(before);
		});

		it('is refused in a transaction that allows deletes', async () => {
			const before = await addEntry(null);
			const truncate = withRetention((tx) => tx.execute(sql`truncate audit_log`));
			await expectRefusal(truncate);
			expect(await entry(before.id)).toEqual(before);
		});

		it('is refused when it reaches the table through the accounts', async () => {
			const person = await addUser();
			const before = await addEntry(person.id);
			const truncate = database.db.execute(sql`truncate "user" cascade`);
			await expectRefusal(truncate);
			expect(await entry(before.id)).toEqual(before);
			const [kept] = await database.db
				.select()
				.from(schema.user)
				.where(eq(schema.user.id, person.id));
			expect(kept).toBeDefined();
		});
	});
});

describe('the status of the migrations', () => {
	// Each test has a database of its own, because two of them change the record.
	let database: TestDatabase;

	beforeEach(async () => {
		database = await createTestDatabase({ migrate: false });
	});
	afterEach(() => database.drop());

	it('has all of them to come in a database that was never migrated', async () => {
		const status = await migrationStatus(database.db);
		expect(status.onDisk.length).toBeGreaterThan(0);
		expect(status.applied).toBe(0);
		expect(status.pending).toEqual(status.onDisk);
	});

	it('has none to come once they are applied', async () => {
		await runMigrations(database.db);
		const status = await migrationStatus(database.db);
		expect(status.applied).toBe(status.onDisk.length);
		expect(status.pending).toEqual([]);
	});

	it('names the migrations that the database has not recorded', async () => {
		await runMigrations(database.db);
		const before = await migrationStatus(database.db);
		await database.db.execute(
			sql`delete from drizzle.__drizzle_migrations where created_at = (select max(created_at) from drizzle.__drizzle_migrations)`
		);
		const status = await migrationStatus(database.db);
		expect(status.applied).toBe(before.onDisk.length - 1);
		expect(status.pending).toEqual(before.onDisk.slice(-1));
	});

	it('knows a database that holds more than the folder does', async () => {
		await runMigrations(database.db);
		await database.db.execute(
			sql`insert into drizzle.__drizzle_migrations (hash, created_at) values ('from-a-newer-release', 9999999999999)`
		);
		const status = await migrationStatus(database.db);
		expect(status.applied).toBe(status.onDisk.length + 1);
		expect(status.pending).toEqual([]);
	});
});
