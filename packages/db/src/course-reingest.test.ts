import { createHash } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addVerdict, createAttempt, resolveAttempt } from './queries/attempt';
import { insertAttemptAsset } from './queries/attempt-asset';
import { addCourseMember, createCourseWithOwner } from './queries/course-member';
import {
	CourseReingestBlocked,
	reingestKept,
	reingestWiped,
	wipeCourseForReingest
} from './queries/course-reingest';
import { rebuildGameOf } from './queries/game-view';
import { savePages } from './queries/ingest';
import { createItem } from './queries/item';
import { createItemTemplate } from './queries/item-template';
import { insertJobRun, startJobRun } from './queries/job-run';
import { createSkill } from './queries/skill';
import { rebuildSkillStates } from './queries/skill-state';
import { insertSourceDocument } from './queries/source-document';
import { startStudySession } from './queries/study-session';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

describe('re-ingesting a course', () => {
	let database: TestDatabase;
	let db: TestDatabase['db'];
	let counter = 0;

	const newUser = async (name: string) => {
		const [row] = await db
			.insert(schema.user)
			.values({ name, email: `reingest${++counter}@example.org`, emailVerified: true })
			.returning();
		return row!;
	};

	const shaOf = (text: string) => createHash('sha256').update(text).digest('hex');

	const countFor = async (table: string, courseId: string) => {
		const result = await db.execute(
			sql`select count(*)::int as n from ${sql.identifier(table)} where course_id = ${courseId}`
		);
		return (result.rows[0] as { n: number }).n;
	};

	/** A course with a file, its pages and content, and a learner who studied in it. */
	const seedCourse = async (ownerId: string, learnerId: string, title: string) => {
		const owned = await createCourseWithOwner(db, { ownerId, title });
		await addCourseMember(db, owned.id, learnerId, 'learner');
		await db.update(schema.course).set({ status: 'active' }).where(eq(schema.course.id, owned.id));
		const sha = shaOf(title);
		const { document } = await insertSourceDocument(db, {
			courseId: owned.id,
			kind: 'lecture',
			filename: 'lecture.pdf',
			mime: 'application/pdf',
			bytes: 10,
			sha256: sha,
			storageKey: `courses/${owned.id}/sources/${sha}/lecture.pdf`,
			uploadedBy: ownerId
		});
		await db
			.update(schema.sourceDocument)
			.set({ parseStatus: 'parsed', pageCount: 1, parser: 'pdfium', parserVersion: '1' })
			.where(eq(schema.sourceDocument.id, document.id));
		await savePages(db, document, [
			{
				number: 1,
				markdown: 'Page',
				textLayer: 'Page',
				confidence: 1,
				method: 'text-layer',
				needsReview: false,
				imageKey: `courses/${owned.id}/sources/${sha}/pages/1.png`
			}
		]);
		const skill = await createSkill(db, {
			courseId: owned.id,
			slug: 'eigen',
			name: 'Eigenvalues',
			status: 'approved'
		});
		const template = await createItemTemplate(db, {
			courseId: owned.id,
			answerType: 'choice',
			promptTemplateMd: 'Is it?',
			status: 'approved',
			skills: [{ skillId: skill.id, role: 'primary' }]
		});
		const item = await createItem(db, {
			templateId: template.id,
			variantKey: 'a',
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
		const session = await startStudySession(db, {
			userId: learnerId,
			courseId: owned.id,
			mode: 'check'
		});
		const tried = await createAttempt(db, {
			userId: learnerId,
			courseId: owned.id,
			itemId: item.id,
			studySessionId: session.id,
			mode: 'check',
			answer: { schema_version: 1, choice: 'yes' },
			modality: 'choice',
			confidence: 3
		});
		await addVerdict(db, {
			attemptId: tried.id,
			source: 'key',
			outcome: 'correct',
			engineVersion: 'test'
		});
		await resolveAttempt(db, tried.id);
		await rebuildSkillStates(db, { userId: learnerId, courseId: owned.id });
		await insertAttemptAsset(db, {
			userId: learnerId,
			courseId: owned.id,
			studySessionId: session.id,
			itemId: item.id,
			captureId: crypto.randomUUID(),
			page: 0,
			storageKey: `handwriting/${learnerId}/${title}/0.jpg`,
			sha256: 'a'.repeat(64),
			mediaType: 'image/jpeg',
			sizeBytes: 10
		});
		await insertJobRun(db, {
			kind: 'ingest.parse',
			queue: 'ingest',
			courseId: owned.id,
			userId: ownerId,
			entityType: 'source_document',
			entityId: document.id,
			inputHash: `hash-${title}`,
			input: { schema_version: 1 }
		});
		await db
			.update(schema.jobRun)
			.set({ status: 'succeeded' })
			.where(eq(schema.jobRun.courseId, owned.id));
		return { course: owned, document };
	};

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
	});
	afterAll(async () => {
		await database.drop();
	});

	it('files every table with a course in it as wiped or kept', async () => {
		const tables = (
			(
				await db.execute(sql`
					select c.table_name as name from information_schema.columns c
					join information_schema.tables t
						on t.table_name = c.table_name and t.table_schema = c.table_schema
					where c.table_schema = 'public' and c.column_name = 'course_id'
						and t.table_type = 'BASE TABLE'
					order by 1`)
			).rows as { name: string }[]
		).map((row) => row.name);
		const planned: string[] = [...reingestWiped, ...Object.keys(reingestKept)];
		expect(tables.filter((name) => !planned.includes(name))).toEqual([]);
		expect(planned.filter((name) => !tables.includes(name))).toEqual([]);
	});

	it('removes what the files made and what learners did, and keeps the course and its files', async () => {
		const owner = await newUser('Owner');
		const learner = await newUser('Learner');
		const { course, document } = await seedCourse(owner.id, learner.id, 'wiped');
		const other = await seedCourse(owner.id, learner.id, 'untouched');
		await rebuildGameOf(db, learner.id);
		const [before] = await db
			.select()
			.from(schema.gameState)
			.where(eq(schema.gameState.userId, learner.id));

		const result = await wipeCourseForReingest(db, course.id);

		expect(result.documents).toEqual([
			{ id: document.id, sha256: document.sha256, uploadedBy: owner.id }
		]);
		expect(result.keys.sort()).toEqual(
			[
				`courses/${course.id}/sources/${shaOf('wiped')}/pages/1.png`,
				`handwriting/${learner.id}/wiped/0.jpg`
			].sort()
		);
		expect(result.counts).toEqual({ documents: 1, learners: 1 });

		for (const table of reingestWiped) expect(await countFor(table, course.id), table).toBe(0);
		expect(await countFor('course_member', course.id)).toBe(2);
		const [kept] = await db
			.select()
			.from(schema.sourceDocument)
			.where(eq(schema.sourceDocument.id, document.id));
		expect(kept).toMatchObject({
			parseStatus: 'uploaded',
			pageCount: null,
			parser: null,
			parserVersion: null
		});
		const [after] = await db.select().from(schema.course).where(eq(schema.course.id, course.id));
		expect(after!.status).toBe('draft');

		// The other course of the same people is as it was, and the learner's XP is what it holds.
		expect(await countFor('skill', other.course.id)).toBe(1);
		expect(await countFor('attempt', other.course.id)).toBe(1);
		expect(await countFor('source_page', other.course.id)).toBe(1);
		const [game] = await db
			.select()
			.from(schema.gameState)
			.where(eq(schema.gameState.userId, learner.id));
		expect(game!.xpTotal).toBeLessThan(before!.xpTotal);
		expect(game!.xpTotal).toBeGreaterThan(0);
	});

	it('refuses while a job of the course is running, and changes nothing', async () => {
		const owner = await newUser('Owner');
		const learner = await newUser('Learner');
		const { course } = await seedCourse(owner.id, learner.id, 'busy');
		const { run } = await insertJobRun(db, {
			kind: 'ingest.segment',
			queue: 'ingest',
			courseId: course.id,
			userId: owner.id,
			entityType: 'source_document',
			entityId: crypto.randomUUID(),
			inputHash: 'running',
			input: { schema_version: 1 }
		});
		await startJobRun(db, run.id);

		await expect(wipeCourseForReingest(db, course.id)).rejects.toBeInstanceOf(
			CourseReingestBlocked
		);
		expect(await countFor('skill', course.id)).toBe(1);
		expect(await countFor('attempt', course.id)).toBe(1);
	});
});
