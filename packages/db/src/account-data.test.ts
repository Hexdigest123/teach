import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	AccountDeletionBlocked,
	auditPseudonym,
	collectAccountData,
	deleteAccountData,
	listBlockingCourses,
	transferCourseOwnership
} from './queries/account-data';
import {
	accountDataPlan,
	exportedTables,
	keptAfterDeletion,
	tablesAwaitingMerge,
	type AccountTablePlan
} from './queries/account-data-plan';
import { recordAudit } from './queries/audit';
import { addVerdict, createAttempt, resolveAttempt } from './queries/attempt';
import { insertAttemptAsset } from './queries/attempt-asset';
import { createCourseWithOwner, addCourseMember } from './queries/course-member';
import { rebuildGame } from './queries/game';
import { createItem } from './queries/item';
import { recordExposure } from './queries/item-exposure';
import { createItemTemplate } from './queries/item-template';
import { createMockExam, createSitting, saveSittingAnswer } from './queries/mock';
import { rebuildSkillStates } from './queries/skill-state';
import { createSkill } from './queries/skill';
import { startStudySession } from './queries/study-session';
import {
	claimReminder,
	createCourseInvitation,
	joinBoard,
	setNotificationSettings
} from './queries/sharing';
import { requestAccountExport } from './queries/account-export';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

interface Reference {
	table: string;
	column: string;
	/** `a` no action, `c` cascade, `n` set null, `r` restrict, or `-` for a column without a key. */
	rule: string;
}

describe('the plan of account data', () => {
	let database: TestDatabase;
	let tables: string[];
	let toUser: Reference[];
	let dependents: { table: string; parent: string }[];
	let namedLikeAPerson: Reference[];

	beforeAll(async () => {
		database = await createTestDatabase();
		const rows = async <T>(query: ReturnType<typeof sql>) =>
			(await database.db.execute(query)).rows as T[];
		tables = (
			await rows<{ name: string }>(
				sql`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`
			)
		).map((row) => row.name);
		toUser = await rows<Reference>(sql`
			select c.conrelid::regclass::text as "table", a.attname as "column", c.confdeltype::text as rule
			from pg_constraint c
			join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
			where c.contype = 'f' and c.confrelid = '"user"'::regclass`);
		dependents = await rows<{ table: string; parent: string }>(sql`
			select distinct c.conrelid::regclass::text as "table", c.confrelid::regclass::text as parent
			from pg_constraint c where c.contype = 'f'`);
		namedLikeAPerson = await rows<Reference>(sql`
			select table_name as "table", column_name as "column", '-' as rule
			from information_schema.columns
			where table_schema = 'public' and data_type in ('uuid', 'text')
				and column_name ~ '(^|_)(user_id|owner_id|actor_id|approved_by|created_by|uploaded_by|invited_by|resolved_by|member_id|learner_id)$'`);
	});
	afterAll(async () => {
		await database.drop();
	});

	it('names every table of the database, and no table that is neither in it nor on its way', () => {
		const planned = Object.keys(accountDataPlan);
		expect(tables.filter((name) => !planned.includes(name))).toEqual([]);
		const missing = planned.filter((name) => !tables.includes(name));
		expect(
			missing.filter((name) => !(tablesAwaitingMerge as readonly string[]).includes(name))
		).toEqual([]);
	});

	it('does not file a table with a key to a person as one without personal data', () => {
		const plan: Record<string, AccountTablePlan> = accountDataPlan;
		for (const reference of toUser) {
			const entry = plan[reference.table];
			expect(entry, `${reference.table} is not in the plan`).toBeDefined();
			expect(['person', 'reference', 'course'], `${reference.table}.${reference.column}`).toContain(
				entry!.kind
			);
			expect(
				entry!.references ?? [],
				`${reference.table}.${reference.column} is not named`
			).toContain(reference.column);
		}
	});

	it('names every column that holds a person, with or without a foreign key', () => {
		const plan: Record<string, AccountTablePlan> = accountDataPlan;
		for (const reference of namedLikeAPerson) {
			// `item_template.created_by` holds the word `user` or `ai`, not a person.
			if (reference.table === 'item_template' && reference.column === 'created_by') continue;
			expect(
				plan[reference.table]?.references ?? [],
				`${reference.table}.${reference.column} holds a person and is not in the plan`
			).toContain(reference.column);
		}
	});

	it('does what the key does: the plan agrees with the delete rule of every key to a person', () => {
		const plan: Record<string, AccountTablePlan> = accountDataPlan;
		const expected: Record<string, string[]> = {
			c: ['cascade'],
			n: ['set null', 'anonymise'],
			a: ['delete']
		};
		for (const reference of toUser) {
			expect(expected[reference.rule], `${reference.table}.${reference.column}`).toContain(
				plan[reference.table]?.columnRules?.[reference.column] ?? plan[reference.table]?.onDelete
			);
		}
	});

	it('files the rows that hang on a personal table as personal or dependent', () => {
		const plan: Record<string, AccountTablePlan> = accountDataPlan;
		const personal = (name: string) => ['person', 'dependent'].includes(plan[name]?.kind ?? '');
		for (const { table, parent } of dependents) {
			if (table === parent || !personal(parent) || plan[table] === undefined) continue;
			// A row that hangs on a person's row is the person's, or goes with the course.
			expect(
				['person', 'dependent', 'course'],
				`${table} hangs on ${parent}, a table of a person's rows`
			).toContain(plan[table].kind);
		}
	});

	it('keeps nothing after the deletion of an account', () => {
		expect(keptAfterDeletion).toEqual([]);
		expect(exportedTables).toContain('attempt');
		expect(exportedTables).not.toContain('verification');
	});
});

const idPattern = (id: string) => `%${id}%`;

describe('account data of a person: export and deletion', () => {
	let database: TestDatabase;
	let db: TestDatabase['db'];
	let counter = 0;
	const now = new Date('2026-12-01T10:00:00Z');

	const newUser = async (name: string) => {
		const [row] = await db
			.insert(schema.user)
			.values({ name, email: `data${++counter}@example.org`, emailVerified: true })
			.returning();
		return row!;
	};

	/** Every row in the database that holds the text, by table: the proof that nothing is left. */
	const mentions = async (text: string): Promise<Record<string, number>> => {
		const tables = (
			(
				await db.execute(
					sql`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`
				)
			).rows as { name: string }[]
		).map((row) => row.name);
		const found: Record<string, number> = {};
		for (const name of tables) {
			const result = await db.execute(
				sql`select count(*)::int as n from ${sql.identifier(name)} t where t::text like ${idPattern(text)}`
			);
			const n = (result.rows[0] as { n: number }).n;
			if (n > 0) found[name] = n;
		}
		return found;
	};

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
	});
	afterAll(async () => {
		await database.drop();
	});

	it('exports every family of a person, leaves the others out, and deletes everything', async () => {
		const subject = await newUser('Subject');
		const other = await newUser('Other');

		// A course of their own with content and a file, one they hand over, and one they study in.
		const own = await createCourseWithOwner(db, { ownerId: subject.id, title: 'Own course' });
		const shared = await createCourseWithOwner(db, { ownerId: subject.id, title: 'Shared course' });
		const theirs = await createCourseWithOwner(db, { ownerId: other.id, title: 'Their course' });
		await addCourseMember(db, shared.id, other.id, 'learner');
		await addCourseMember(db, theirs.id, subject.id, 'editor');

		const skill = await createSkill(db, {
			courseId: own.id,
			slug: 'eigen',
			name: 'Eigenvalues',
			status: 'approved'
		});
		const template = await createItemTemplate(db, {
			courseId: own.id,
			answerType: 'choice',
			promptTemplateMd: 'Is it?',
			status: 'approved',
			skills: [{ skillId: skill.id, role: 'primary' }]
		});
		const makeItem = (variantKey: string) =>
			createItem(db, {
				templateId: template.id,
				variantKey,
				status: 'active',
				promptMd: 'Is it?',
				expected: { schema_version: 1, correct: ['yes'] },
				checkerSpec: { schema_version: 1, primitive: 'key' },
				choices: {
					schema_version: 1,
					options: [
						{ id: 'yes', text_md: 'Yes' },
						{ id: 'no', text_md: 'No' }
					]
				}
			});
		const items = [await makeItem('a'), await makeItem('b'), await makeItem('c')];

		const session = await startStudySession(db, {
			userId: subject.id,
			courseId: own.id,
			mode: 'check'
		});
		const attempts = [];
		for (const [index, item] of items.slice(0, 2).entries()) {
			attempts.push(
				await createAttempt(db, {
					userId: subject.id,
					courseId: own.id,
					itemId: item.id,
					studySessionId: session.id,
					mode: 'check',
					answer: { schema_version: 1, choice: 'yes' },
					modality: 'choice',
					confidence: 3
				})
			);
			await addVerdict(db, {
				attemptId: attempts[index]!.id,
				source: 'key',
				outcome: index === 0 ? 'correct' : 'incorrect',
				engineVersion: 'test'
			});
			await resolveAttempt(db, attempts[index]!.id);
		}
		const first = attempts[0]!;
		await db.insert(schema.feedback).values({ attemptId: first.id, bodyMd: 'Well done.' });
		await db.insert(schema.proofAssessment).values({
			attemptId: first.id,
			assessor: 'grader',
			promptVersion: '1',
			result: { schema_version: 1 }
		});
		await rebuildSkillStates(db, { userId: subject.id, courseId: own.id });
		await rebuildGame(db, subject.id, { facts: { due: new Set(), introducible: new Set() } });
		await db
			.insert(schema.badgeAward)
			.values({ userId: subject.id, badge: 'steady', evidence: { schema_version: 1 } })
			.onConflictDoNothing();

		await recordExposure(db, {
			userId: subject.id,
			courseId: own.id,
			itemId: items[0]!.id,
			kind: 'worked_example'
		});

		await db.insert(schema.pathPass).values({
			userId: subject.id,
			courseId: own.id,
			nodeKey: `skill:${items[0]!.id}:intro`,
			kind: 'lesson',
			sessionId: session.id
		});

		const photoKey = `users/${subject.id}/attempts/${first.id}/0.jpg`;
		await insertAttemptAsset(db, {
			userId: subject.id,
			courseId: own.id,
			studySessionId: session.id,
			itemId: items[0]!.id,
			captureId: crypto.randomUUID(),
			page: 0,
			storageKey: photoKey,
			sha256: 'a'.repeat(64),
			mediaType: 'image/jpeg',
			sizeBytes: 10
		});

		// A document of their own course, and one they uploaded to the course of someone else.
		const [document] = await db
			.insert(schema.sourceDocument)
			.values({
				courseId: own.id,
				kind: 'lecture',
				filename: 'Script.pdf',
				mime: 'application/pdf',
				bytes: 100,
				sha256: 'b'.repeat(64),
				storageKey: `courses/${own.id}/sources/${'b'.repeat(64)}/original.pdf`,
				uploadedBy: subject.id
			})
			.returning();
		await db.insert(schema.sourcePage).values({
			documentId: document!.id,
			courseId: own.id,
			number: 1,
			markdown: 'Page',
			confidence: 0.9,
			method: 'direct',
			imageKey: `courses/${own.id}/sources/${'b'.repeat(64)}/pages/1.png`
		});
		await db.insert(schema.sourceChunk).values({
			documentId: document!.id,
			courseId: own.id,
			ordinal: 0,
			pageFrom: 1,
			pageTo: 1,
			kind: 'text',
			contentMd: 'Page',
			contentHash: 'h'
		});
		const [others] = await db
			.insert(schema.sourceDocument)
			.values({
				courseId: theirs.id,
				kind: 'sheet',
				filename: 'Sheet.pdf',
				mime: 'application/pdf',
				bytes: 50,
				sha256: 'c'.repeat(64),
				storageKey: `courses/${theirs.id}/sources/${'c'.repeat(64)}/original.pdf`,
				uploadedBy: subject.id
			})
			.returning();

		// A mock exam of their own course and their sitting.
		const exam = await createMockExam(db, {
			courseId: own.id,
			title: 'Mock',
			durationMinutes: 60,
			createdBy: subject.id,
			parts: [{ itemId: items[2]!.id, points: 4 }]
		});
		const { sitting } = await createSitting(db, {
			exam,
			userId: subject.id,
			startedAt: now,
			deadlineAt: new Date(now.getTime() + 3_600_000),
			predictedBand: { schema_version: 1 },
			itemIds: [items[2]!.id]
		});
		const [part] = await db
			.select()
			.from(schema.mockExamPart)
			.where(eq(schema.mockExamPart.mockExamId, exam.id));
		await saveSittingAnswer(db, {
			sittingId: sitting.id,
			partId: part!.id,
			answer: { schema_version: 1, raw: 'x' },
			now
		});

		// Sharing, settings, sign-in and the records that carry no key.
		await joinBoard(db, shared.id, subject.id);
		await setNotificationSettings(db, subject.id, { dailyReminder: true, reminderMinute: 600 });
		await claimReminder(db, subject.id, '2026-12-01', 2);
		await createCourseInvitation(
			db,
			{ courseId: shared.id, email: subject.email, role: 'editor' },
			{ id: other.id },
			now
		).catch(() => undefined);
		await createCourseInvitation(
			db,
			{ courseId: shared.id, email: 'guest@example.org', role: 'learner' },
			{ id: subject.id },
			now
		);
		await db.insert(schema.invitation).values({
			email: subject.email,
			role: 'member',
			tokenHash: 'inv-hash',
			expiresAt: new Date(now.getTime() + 1000),
			acceptedAt: now,
			invitedBy: other.id
		});
		await db.insert(schema.account).values({
			accountId: subject.id,
			providerId: 'email-otp',
			userId: subject.id,
			accessToken: 'secret-access-token'
		});
		await db.insert(schema.session).values({
			token: 'secret-session-token',
			userId: subject.id,
			expiresAt: new Date(now.getTime() + 1000),
			ipAddress: '203.0.113.9'
		});
		await db.insert(schema.passkey).values({
			name: 'Laptop',
			publicKey: 'secret-public-key',
			userId: subject.id,
			credentialID: 'credential-1',
			counter: 1,
			deviceType: 'multiDevice',
			backedUp: true
		});
		await db.insert(schema.verification).values({
			identifier: `sign-in-otp-${subject.email}`,
			value: '123456:0',
			expiresAt: new Date(now.getTime() + 1000)
		});
		await recordAudit(db, { actorId: subject.id, action: 'auth.sign_in', ipHash: 'hash-1' });
		await recordAudit(db, {
			actorId: other.id,
			action: 'user.promote',
			entityType: 'user',
			entityId: subject.id,
			detail: { email: subject.email }
		});
		await db.insert(schema.llmCall).values({
			role: 'tutor',
			model: 'm',
			promptId: 'p',
			promptVersion: 1,
			status: 'ok',
			userId: subject.id
		});
		await db.insert(schema.jobRun).values({
			kind: 'handwriting.transcribe',
			queue: 'default',
			userId: subject.id,
			entityType: 'capture',
			entityId: crypto.randomUUID(),
			inputHash: 'x',
			input: { schema_version: 1 }
		});
		await db.insert(schema.leanGoldenRun).values({
			fingerprintKey: 'k',
			fingerprint: { schema_version: 1 },
			report: { schema_version: 1 },
			kernel: 'fake',
			passes: true,
			createdBy: subject.id
		});
		await db.insert(schema.formalStatement).values({
			templateId: template.id,
			statementMd: 'Statement',
			approvedBy: subject.id
		});
		const { export: requested } = await requestAccountExport(db, subject.id);
		await db
			.update(schema.accountExport)
			.set({
				status: 'ready',
				storageKey: `exports/${subject.id}/${requested.id}.zip`,
				bytes: 1,
				expiresAt: now
			})
			.where(eq(schema.accountExport.id, requested.id));
		// Flags of an item, one the person raised and one they resolved for somebody else, and the
		// state of a bulk review of templates.
		await db.insert(schema.itemFlag).values([
			{ userId: subject.id, itemId: items[0]!.id, courseId: own.id, kind: 'other', note: 'mine' },
			{
				userId: other.id,
				itemId: items[1]!.id,
				courseId: own.id,
				kind: 'other',
				status: 'accepted',
				resolvedBy: subject.id,
				resolvedAt: now
			}
		]);
		await db
			.insert(schema.templateBulkReview)
			.values({ courseId: own.id, userId: subject.id, state: { schema_version: 1 } });

		// What the other person owns must survive: count it by the mentions of their identifier.
		const othersBefore = await mentions(other.id);

		// --- export
		const data = await collectAccountData(db, subject.id);
		for (const name of exportedTables) {
			expect(data.tables[name]?.length ?? 0, `the export has no row of ${name}`).toBeGreaterThan(0);
		}
		const exported = JSON.stringify(data);
		for (const secret of [
			'secret-access-token',
			'secret-session-token',
			'secret-public-key',
			'hash-1'
		]) {
			expect(exported).not.toContain(secret);
		}
		expect(exported).not.toContain(other.email);
		expect(data.tables.user).toHaveLength(1);
		expect(data.files.map((file) => file.key)).toEqual(
			expect.arrayContaining([photoKey, document!.storageKey, others!.storageKey])
		);

		// --- deletion is refused while the course they own has other members
		const blocking = await listBlockingCourses(db, subject.id);
		expect(blocking.map((entry) => entry.id)).toEqual([shared.id]);
		await expect(deleteAccountData(db, subject.id)).rejects.toBeInstanceOf(AccountDeletionBlocked);
		expect(await mentions(subject.id)).not.toEqual({});

		// --- ...and goes ahead once the course belongs to somebody else
		expect(await transferCourseOwnership(db, shared.id, subject.id, other.id)).toBe(true);
		expect(await listBlockingCourses(db, subject.id)).toEqual([]);

		const deletion = await deleteAccountData(db, subject.id);
		expect(deletion.counts.courses).toBe(1);
		expect(deletion.keys).toEqual(
			expect.arrayContaining([
				photoKey,
				document!.storageKey,
				`exports/${subject.id}/${requested.id}.zip`,
				`courses/${own.id}/sources/${'b'.repeat(64)}/pages/1.png`,
				`courses/${own.id}/sources/${'b'.repeat(64)}/parsed.md`
			])
		);
		// The file the person put into the course of somebody else stays with that course.
		expect(deletion.keys).not.toContain(others!.storageKey);

		const left = await mentions(subject.id);
		const allowed = new Set<string>(keptAfterDeletion);
		expect(
			Object.keys(left).filter((name) => !allowed.has(name)),
			JSON.stringify(left)
		).toEqual([]);
		expect(await mentions(subject.email)).toEqual({});
		expect(Object.keys(await mentions(auditPseudonym(subject.id)))).toEqual(['audit_log']);

		// The other person's rows are as they were, and their course lost nothing but the member.
		// Three tables change for them: the course they were handed, the invitation that was meant
		// for the deleted address, and their flag on an item of a course that went.
		const {
			course: gainedCourse,
			invitation: lostInvitation,
			item_flag: flagsAfter,
			...othersAfter
		} = await mentions(other.id);
		const {
			course: ownedBefore,
			invitation: invitedBefore,
			item_flag: flagsBefore,
			...othersKept
		} = othersBefore;
		expect(othersAfter).toEqual(othersKept);
		expect(gainedCourse).toBe(ownedBefore! + 1);
		// Their flag sat on an item of the course that went with the account.
		expect([flagsBefore, flagsAfter]).toEqual([1, undefined]);
		expect([lostInvitation, invitedBefore]).toEqual([undefined, 1]);
		const stillThere = await db
			.select()
			.from(schema.sourceDocument)
			.where(eq(schema.sourceDocument.id, others!.id));
		expect(stillThere).toHaveLength(1);
		expect(stillThere[0]!.uploadedBy).toBeNull();
		const courses = await db.select({ id: schema.course.id }).from(schema.course);
		expect(courses.map((row) => row.id).sort()).toEqual([shared.id, theirs.id].sort());
		const [after] = await db.select().from(schema.course).where(eq(schema.course.id, shared.id));
		expect(after!.ownerId).toBe(other.id);
	});
});
