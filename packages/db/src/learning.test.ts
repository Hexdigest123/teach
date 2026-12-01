import {
	CURRENT_POLICY_VERSION,
	POLICY_V1,
	POLICY_V1_STORED,
	POLICY_V2,
	POLICY_V2_STORED,
	toClientItem,
	type ServerItem
} from '@teach/core';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	addFeedback,
	addVerdict,
	createAttempt,
	findAttempt,
	listFeedback,
	listVerdicts,
	resolveAttempt
} from './queries/attempt';
import { createCourse, findCourse, listCoursesOwnedBy, softDeleteCourse } from './queries/course';
import { violatedConstraint } from './queries/errors';
import {
	createItem,
	findClientItem,
	findServerItem,
	listServerItems,
	setItemSkills
} from './queries/item';
import { createItemTemplate, listTemplateSkills, setTemplateSkills } from './queries/item-template';
import { LearningError } from './queries/learning-error';
import { getPolicy } from './queries/policy';
import { createSkill, listSkills } from './queries/skill';
import { endStudySession, startStudySession } from './queries/study-session';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

async function failure(statement: Promise<unknown>): Promise<unknown> {
	try {
		await statement;
	} catch (error) {
		return error;
	}
	throw new Error('expected the statement to fail');
}

/** The messages of an error and of the driver error it wraps. */
const messages = (error: unknown): string => {
	const found: string[] = [];
	for (let current = error; current instanceof Error; current = current.cause) {
		found.push(current.message);
	}
	return found.join(' / ');
};

const constraintOf = async (statement: Promise<unknown>) =>
	violatedConstraint(await failure(statement));

describe('learning tables', () => {
	let database: TestDatabase;
	let db: TestDatabase['db'];
	let counter = 0;

	const newUser = async () => {
		const [row] = await db
			.insert(schema.user)
			.values({ name: 'Person', email: `person${++counter}@example.org` })
			.returning();
		return row!;
	};

	/** A course with one skill, a template that trains it and one choice item. */
	async function fixture() {
		const owner = await newUser();
		const course = await createCourse(db, { ownerId: owner.id, title: 'Linear algebra' });
		const skill = await createSkill(db, {
			courseId: course.id,
			slug: 'diagonalisable',
			name: 'Decide whether a matrix is diagonalisable'
		});
		const template = await createItemTemplate(db, {
			courseId: course.id,
			answerType: 'choice',
			promptTemplateMd: 'Is the matrix diagonalisable?',
			skills: [{ skillId: skill.id, role: 'primary' }]
		});
		const item = await createItem(db, {
			templateId: template.id,
			variantKey: `v${++counter}`,
			promptMd: 'Is the matrix diagonalisable?',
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
		return { owner, course, skill, template, item };
	}

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
	});
	afterAll(() => database.drop());

	describe('policy', () => {
		it('seeds version 1 as stored, and reads it back with the keys added later', async () => {
			const [stored] = await db
				.execute<{ params: unknown }>(sql`select params from policy where version = 1`)
				.then((result) => result.rows);
			expect(stored?.params).toEqual(POLICY_V1_STORED);
			expect((await getPolicy(db, 1))?.params).toEqual(POLICY_V1);
		});

		it('seeds version 2 equal to the constant of core', async () => {
			const [stored] = await db
				.execute<{ params: unknown }>(sql`select params from policy where version = 2`)
				.then((result) => result.rows);
			expect(stored?.params).toEqual(POLICY_V2_STORED);
			expect((await getPolicy(db, 2))?.params).toEqual(POLICY_V2);
		});

		it('makes the current version the default policy of a course and an attempt', async () => {
			const { course } = await fixture();
			expect(course.policyVersion).toBe(CURRENT_POLICY_VERSION);
		});
	});

	describe('course and skill', () => {
		it('lists courses by owner and hides a deleted one', async () => {
			const owner = await newUser();
			const first = await createCourse(db, { ownerId: owner.id, title: '  Analysis  ' });
			await createCourse(db, { ownerId: owner.id, title: 'Stochastics', locale: 'en' });
			expect(first.title).toBe('Analysis');
			expect((await listCoursesOwnedBy(db, owner.id)).map((c) => c.title)).toEqual([
				'Analysis',
				'Stochastics'
			]);

			await softDeleteCourse(db, first.id);
			expect(await findCourse(db, first.id)).toBeUndefined();
			expect(await listCoursesOwnedBy(db, owner.id)).toHaveLength(1);
		});

		it('refuses an empty title, an unknown status and a missing policy', async () => {
			const owner = await newUser();
			expect(await constraintOf(createCourse(db, { ownerId: owner.id, title: '  ' }))).toBe(
				'course_title'
			);
			expect(
				await constraintOf(
					db.execute(
						sql`insert into course (owner_id, title, status) values (${owner.id}, 'x', 'open')`
					)
				)
			).toBe('course_status');
			expect(
				await constraintOf(createCourse(db, { ownerId: owner.id, title: 'x', policyVersion: 99 }))
			).toBe('course_policy_version_policy_version_fk');
		});

		it('keeps a skill slug unique inside its course only', async () => {
			const { course, skill } = await fixture();
			const other = await createCourse(db, { ownerId: course.ownerId, title: 'Other' });
			expect(
				await constraintOf(
					createSkill(db, { courseId: course.id, slug: skill.slug, name: 'again' })
				)
			).toBe('skill_course_slug_unique');
			await expect(
				createSkill(db, { courseId: other.id, slug: skill.slug, name: 'same slug, other course' })
			).resolves.toBeDefined();
			expect(await listSkills(db, course.id)).toHaveLength(1);
		});

		it.each([
			['a slug with capitals', { slug: 'Matrix', examWeight: 0 }, 'skill_slug'],
			['an exam weight above 1', { slug: 'ok', examWeight: 1.5 }, 'skill_exam_weight']
		])('refuses %s', async (_, values, constraint) => {
			const { course } = await fixture();
			expect(
				await constraintOf(createSkill(db, { courseId: course.id, name: 'x', ...values }))
			).toBe(constraint);
		});

		it('removes skills, templates and items with the course', async () => {
			const { course, item } = await fixture();
			await db.delete(schema.course).where(eq(schema.course.id, course.id));
			expect(await findServerItem(db, item.id)).toBeUndefined();
			expect(await listSkills(db, course.id)).toEqual([]);
		});
	});

	describe('templates and items', () => {
		it('creates an item that copies the skills and the time estimate of its template', async () => {
			const { skill, item } = await fixture();
			expect(item.skillIds).toEqual([skill.id]);
			expect(item.expectedSeconds).toBe(120);
			expect(item.status).toBe('draft');
			expect(item.visibility).toBe('server');
		});

		it('refuses skills of another course and a second primary skill', async () => {
			const { course, skill, template } = await fixture();
			const other = await createCourse(db, { ownerId: course.ownerId, title: 'Other' });
			const foreign = await createSkill(db, {
				courseId: other.id,
				slug: 'foreign',
				name: 'Foreign'
			});
			const second = await createSkill(db, { courseId: course.id, slug: 'second', name: 'Second' });

			await expect(
				setTemplateSkills(db, template.id, [{ skillId: foreign.id, role: 'primary' }])
			).rejects.toMatchObject({ code: 'skill_not_in_course' });
			await expect(
				setTemplateSkills(db, template.id, [
					{ skillId: skill.id, role: 'primary' },
					{ skillId: second.id, role: 'primary' }
				])
			).rejects.toMatchObject({ code: 'two_primary_skills' });
			// The database refuses a second primary skill even without the query layer.
			expect(
				await constraintOf(
					db.insert(schema.templateSkill).values({
						templateId: template.id,
						skillId: second.id,
						role: 'primary'
					})
				)
			).toBe('template_skill_one_primary_idx');

			await setTemplateSkills(db, template.id, [
				{ skillId: skill.id, role: 'primary' },
				{ skillId: second.id, role: 'secondary' }
			]);
			expect(await listTemplateSkills(db, template.id)).toHaveLength(2);
		});

		it('keeps an item in the course of its template', async () => {
			const { course, template } = await fixture();
			const other = await createCourse(db, { ownerId: course.ownerId, title: 'Other' });
			const insert = db.insert(schema.item).values({
				templateId: template.id,
				courseId: other.id,
				variantKey: 'stray',
				answerType: 'choice',
				promptMd: 'x',
				checkerSpec: { schema_version: 1 }
			});
			expect(await constraintOf(insert)).toBe('item_template_course_fk');
		});

		it('keeps a variant key unique per template', async () => {
			const { template, item } = await fixture();
			const again = createItem(db, {
				templateId: template.id,
				variantKey: item.variantKey,
				promptMd: 'x',
				checkerSpec: { schema_version: 1 }
			});
			expect(await constraintOf(again)).toBe('item_template_variant_unique');
		});

		it.each([
			['a checker specification without schema_version', 'checker_spec', `'{}'::jsonb`],
			['hints that are not versioned', 'hints', `'{"rungs": []}'::jsonb`],
			['choices that are not versioned', 'choices', `'[]'::jsonb`]
		])('refuses %s', async (_, column, value) => {
			const { template, course } = await fixture();
			const columns = column === 'checker_spec' ? '' : `, checker_spec`;
			const statement = sql.raw(
				column === 'checker_spec'
					? `insert into item (template_id, course_id, variant_key, answer_type, prompt_md, checker_spec) values ('${template.id}', '${course.id}', 'bad', 'choice', 'x', ${value})`
					: `insert into item (template_id, course_id, variant_key, answer_type, prompt_md${columns}, ${column}) values ('${template.id}', '${course.id}', 'bad', 'choice', 'x', '{"schema_version": 1}'::jsonb, ${value})`
			);
			expect(await constraintOf(db.execute(statement))).toMatch(/schema_version$/);
		});

		it('changes the skills of an item and refuses those of another course', async () => {
			const { course, item } = await fixture();
			const other = await createCourse(db, { ownerId: course.ownerId, title: 'Other' });
			const foreign = await createSkill(db, {
				courseId: other.id,
				slug: 'foreign',
				name: 'Foreign'
			});
			const mine = await createSkill(db, { courseId: course.id, slug: 'mine', name: 'Mine' });
			await expect(
				setItemSkills(db, item.id, [{ skillId: foreign.id, role: 'primary' }])
			).rejects.toBeInstanceOf(LearningError);
			await setItemSkills(db, item.id, [{ skillId: mine.id, role: 'secondary' }]);
			expect((await findServerItem(db, item.id))?.skillIds).toEqual([mine.id]);
		});

		it('keeps the key on the server: the client item read from the database has none of it', async () => {
			const { template } = await fixture();
			const sentinel = 'KEYMATERIAL-from-the-database';
			const created = await createItem(db, {
				templateId: template.id,
				variantKey: 'sentinel',
				promptMd: 'Which?',
				params: { schema_version: 1, seed: sentinel },
				expected: { schema_version: 1, correct: [sentinel] },
				checkerSpec: { schema_version: 1, primitive: 'key', note: sentinel },
				referenceSolutionMd: sentinel,
				hints: { schema_version: 1, rungs: [sentinel, sentinel] },
				choices: {
					schema_version: 1,
					options: [{ id: 'a', text_md: 'A', correct: true, why: sentinel }]
				},
				tests: { schema_version: 1, hidden: [{ input: [1], output: sentinel }] }
			});

			const server = await findServerItem(db, created.id);
			expect(JSON.stringify(server)).toContain(sentinel);
			const client = await findClientItem(db, created.id);
			expect(client).toEqual(toClientItem(server as ServerItem));
			expect(JSON.stringify(client)).not.toContain('KEYMATERIAL');
			expect(client).toMatchObject({
				visibility: 'client',
				hintCount: 2,
				layout: { kind: 'choice', options: [{ id: 'a', textMd: 'A' }] }
			});

			const listed = await listServerItems(db, created.courseId, { templateId: template.id });
			expect(listed.map((entry) => entry.variantKey)).toContain('sentinel');
		});

		it('never changes an existing item when its template changes', async () => {
			const { template, item } = await fixture();
			await db
				.update(schema.itemTemplate)
				.set({ promptTemplateMd: 'A different prompt', status: 'retired' })
				.where(eq(schema.itemTemplate.id, template.id));
			expect((await findServerItem(db, item.id))?.promptMd).toBe('Is the matrix diagonalisable?');
		});
	});

	describe('study sessions and attempts', () => {
		it('stores a pending attempt under the policy of the course', async () => {
			const { owner, course, item } = await fixture();
			const session = await startStudySession(db, {
				userId: owner.id,
				courseId: course.id,
				mode: 'check'
			});
			expect(session.plan).toEqual({ schema_version: 1, tasks: [] });
			const row = await createAttempt(db, {
				userId: owner.id,
				courseId: course.id,
				itemId: item.id,
				studySessionId: session.id,
				mode: 'check',
				answer: { schema_version: 1, value: 'yes' },
				modality: 'choice',
				confidence: 3,
				durationMs: 4200
			});
			expect(row).toMatchObject({
				outcome: 'pending',
				outcomeSource: null,
				fsrsGrade: null,
				policyVersion: CURRENT_POLICY_VERSION,
				hintRung: 0,
				revealed: false
			});
		});

		it('refuses a second answer to one item in one check session, but not in practice', async () => {
			const { owner, course, item } = await fixture();
			const answer = { schema_version: 1, value: 'yes' };
			const base = {
				userId: owner.id,
				courseId: course.id,
				itemId: item.id,
				answer,
				modality: 'choice' as const
			};

			const check = await startStudySession(db, {
				userId: owner.id,
				courseId: course.id,
				mode: 'check'
			});
			await createAttempt(db, { ...base, studySessionId: check.id, mode: 'check' });
			await expect(
				createAttempt(db, { ...base, studySessionId: check.id, mode: 'check' })
			).rejects.toMatchObject({ code: 'already_answered' });

			const practice = await startStudySession(db, {
				userId: owner.id,
				courseId: course.id,
				mode: 'practice'
			});
			await createAttempt(db, { ...base, studySessionId: practice.id, mode: 'practice' });
			await expect(
				createAttempt(db, { ...base, studySessionId: practice.id, mode: 'practice' })
			).resolves.toBeDefined();
		});

		it('keeps an attempt within the learner and the course of its session and item', async () => {
			const { owner, course, item } = await fixture();
			const stranger = await newUser();
			const otherCourse = await createCourse(db, { ownerId: owner.id, title: 'Other' });
			const base = {
				courseId: course.id,
				itemId: item.id,
				mode: 'check' as const,
				answer: { schema_version: 1 },
				modality: 'choice' as const
			};

			const strangers = await startStudySession(db, {
				userId: stranger.id,
				courseId: course.id,
				mode: 'check'
			});
			expect(
				await constraintOf(
					createAttempt(db, { ...base, userId: owner.id, studySessionId: strangers.id })
				)
			).toBe('attempt_study_session_fk');
			expect(
				await constraintOf(
					createAttempt(db, { ...base, userId: owner.id, courseId: otherCourse.id })
				)
			).toBe('attempt_item_course_fk');
		});

		it.each([
			['a confidence of 5', { confidence: 5 }, 'attempt_confidence'],
			['a hint rung of 5', { hintRung: 5 }, 'attempt_hint_rung'],
			['a negative duration', { durationMs: -1 }, 'attempt_duration']
		])('refuses %s', async (_, values, constraint) => {
			const { owner, course, item } = await fixture();
			const insert = createAttempt(db, {
				userId: owner.id,
				courseId: course.id,
				itemId: item.id,
				mode: 'practice',
				answer: { schema_version: 1 },
				modality: 'choice',
				...values
			});
			expect(await constraintOf(insert)).toBe(constraint);
		});

		it('marks a session as ended, and as finished only when every task was answered', async () => {
			const { owner, course } = await fixture();
			const left = await startStudySession(db, {
				userId: owner.id,
				courseId: course.id,
				mode: 'check'
			});
			const done = await startStudySession(db, {
				userId: owner.id,
				courseId: course.id,
				mode: 'check'
			});
			expect(await endStudySession(db, left.id, { finished: false })).toMatchObject({
				finishedAt: null
			});
			expect((await endStudySession(db, left.id, { finished: true }))?.finishedAt).toBeNull();
			const finished = await endStudySession(db, done.id, { finished: true });
			expect(finished?.endedAt).toBeInstanceOf(Date);
			expect(finished?.finishedAt).toBeInstanceOf(Date);
		});
	});

	describe('attempt is append-only', () => {
		async function pending() {
			const { owner, course, item } = await fixture();
			const row = await createAttempt(db, {
				userId: owner.id,
				courseId: course.id,
				itemId: item.id,
				mode: 'check',
				answer: { schema_version: 1, value: 'yes' },
				modality: 'choice'
			});
			return { row, owner, course, item };
		}

		it('refuses a change to anything but the outcome', async () => {
			const { row } = await pending();
			await expect(
				db.update(schema.attempt).set({ confidence: 4 }).where(eq(schema.attempt.id, row.id))
			).rejects.toThrow();
			const error = await failure(
				db
					.update(schema.attempt)
					.set({ answer: { schema_version: 1, value: 'no' } })
					.where(eq(schema.attempt.id, row.id))
			);
			expect(messages(error)).toContain('append-only');
			expect((await findAttempt(db, row.id))?.answer).toEqual({ schema_version: 1, value: 'yes' });
		});

		it('writes the outcome once, and a correction only when it says so', async () => {
			const { row } = await pending();
			await db
				.update(schema.attempt)
				.set({ outcome: 'correct', outcomeSource: 'key', fsrsGrade: 3 })
				.where(eq(schema.attempt.id, row.id));
			await expect(
				db.update(schema.attempt).set({ outcome: 'incorrect' }).where(eq(schema.attempt.id, row.id))
			).rejects.toThrow();
			expect((await findAttempt(db, row.id))?.outcome).toBe('correct');
		});

		it('refuses an outcome that contradicts its source', async () => {
			const { row } = await pending();
			expect(
				await constraintOf(
					db
						.update(schema.attempt)
						.set({ outcomeSource: 'key' })
						.where(eq(schema.attempt.id, row.id))
				)
			).toBe('attempt_resolution');
			expect(
				await constraintOf(
					db
						.update(schema.attempt)
						.set({ outcome: 'inconclusive', outcomeSource: 'ai+self' })
						.where(eq(schema.attempt.id, row.id))
				)
			).toBe('attempt_resolution');
		});

		it('is removed together with its course', async () => {
			const { row, course } = await pending();
			await db.delete(schema.course).where(eq(schema.course.id, course.id));
			expect(await findAttempt(db, row.id)).toBeUndefined();
		});
	});

	describe('verdicts and resolution', () => {
		async function attemptWith() {
			const { owner, course, item } = await fixture();
			const row = await createAttempt(db, {
				userId: owner.id,
				courseId: course.id,
				itemId: item.id,
				mode: 'check',
				answer: { schema_version: 1, value: 'yes' },
				modality: 'choice'
			});
			return row;
		}

		it('lists the verdicts and the feedback of an attempt', async () => {
			const row = await attemptWith();
			await addVerdict(db, {
				attemptId: row.id,
				source: 'key',
				outcome: 'correct',
				engineVersion: 'key-1'
			});
			await addVerdict(db, {
				attemptId: row.id,
				source: 'cas',
				outcome: 'correct',
				score: 1,
				firstErrorStep: undefined,
				engineVersion: 'cas-1'
			});
			expect((await listVerdicts(db, row.id)).map((v) => v.source)).toEqual(['key', 'cas']);

			await addFeedback(db, {
				attemptId: row.id,
				bodyMd: 'Because.',
				model: 'm',
				promptVersion: 'p1'
			});
			const [entry] = await listFeedback(db, row.id);
			expect(entry).toMatchObject({
				bodyMd: 'Because.',
				citations: { schema_version: 1, items: [] }
			});
		});

		it.each([
			['a score above 1', { score: 2 }, 'verdict_score'],
			['a first error step of 0', { firstErrorStep: 0 }, 'verdict_first_error_step'],
			['an empty engine version', { engineVersion: ' ' }, 'verdict_engine_version']
		])('refuses %s', async (_, values, constraint) => {
			const row = await attemptWith();
			const insert = addVerdict(db, {
				attemptId: row.id,
				source: 'cas',
				outcome: 'incorrect',
				engineVersion: 'cas-1',
				...values
			});
			expect(await constraintOf(insert)).toBe(constraint);
		});

		it('refuses to resolve without a verdict, and resolves a deterministic verdict once', async () => {
			const row = await attemptWith();
			await expect(resolveAttempt(db, row.id)).rejects.toMatchObject({ code: 'no_verdicts' });

			await addVerdict(db, {
				attemptId: row.id,
				source: 'key',
				outcome: 'correct',
				engineVersion: 'key-1'
			});
			const { attempt, resolution } = await resolveAttempt(db, row.id, {
				grade: (r) => (r.outcome === 'correct' ? 3 : 1)
			});
			expect(resolution).toMatchObject({ outcome: 'correct', source: 'key', conflict: false });
			expect(attempt).toMatchObject({ outcome: 'correct', outcomeSource: 'key', fsrsGrade: 3 });

			await expect(resolveAttempt(db, row.id)).rejects.toMatchObject({ code: 'already_resolved' });
		});

		it('records an inconclusive outcome without source and without a grade', async () => {
			const row = await attemptWith();
			await addVerdict(db, {
				attemptId: row.id,
				source: 'ai',
				outcome: 'correct',
				engineVersion: 'ai-1'
			});
			const { attempt } = await resolveAttempt(db, row.id, { grade: () => 3 });
			expect(attempt).toMatchObject({
				outcome: 'inconclusive',
				outcomeSource: null,
				fsrsGrade: null
			});
		});

		it('reports a conflict between deterministic verdicts', async () => {
			const row = await attemptWith();
			await addVerdict(db, {
				attemptId: row.id,
				source: 'key',
				outcome: 'correct',
				engineVersion: 'key-1'
			});
			await addVerdict(db, {
				attemptId: row.id,
				source: 'cas',
				outcome: 'incorrect',
				engineVersion: 'cas-1'
			});
			const { attempt, resolution } = await resolveAttempt(db, row.id);
			expect(resolution.conflict).toBe(true);
			expect(attempt.outcome).toBe('inconclusive');
		});

		it('corrects a resolved attempt after an accepted appeal, with a verdict added', async () => {
			const row = await attemptWith();
			await addVerdict(db, {
				attemptId: row.id,
				source: 'cas',
				outcome: 'incorrect',
				engineVersion: 'cas-1'
			});
			await resolveAttempt(db, row.id);
			await addVerdict(db, {
				attemptId: row.id,
				source: 'cas',
				outcome: 'correct',
				engineVersion: 'cas-1.1'
			});
			const { attempt } = await resolveAttempt(db, row.id, { correction: true, grade: () => 3 });
			expect(attempt).toMatchObject({ outcome: 'correct', outcomeSource: 'cas', fsrsGrade: 3 });
			// The correction was allowed for that transaction only.
			await expect(
				db.update(schema.attempt).set({ outcome: 'incorrect' }).where(eq(schema.attempt.id, row.id))
			).rejects.toThrow();
		});

		it('does not resolve one attempt twice at the same time', async () => {
			const row = await attemptWith();
			await addVerdict(db, {
				attemptId: row.id,
				source: 'key',
				outcome: 'correct',
				engineVersion: 'key-1'
			});
			const results = await Promise.allSettled([
				resolveAttempt(db, row.id),
				resolveAttempt(db, row.id)
			]);
			expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
			expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
		});
	});
});

/**
 * The integration test of M2's data package: the whole path through the query layer in a real
 * database, from course to resolved outcome.
 */
describe('integration: from course to outcome', () => {
	let database: TestDatabase;

	beforeAll(async () => {
		database = await createTestDatabase();
	});
	afterAll(() => database.drop());

	it('creates course, skill, template, item, session, attempt and verdicts, and resolves the outcome', async () => {
		const { db } = database;
		const [teacher] = await db
			.insert(schema.user)
			.values({ name: 'Teacher', email: 'teacher@example.org' })
			.returning();
		const [learner] = await db
			.insert(schema.user)
			.values({ name: 'Learner', email: 'learner@example.org' })
			.returning();

		const course = await createCourse(db, {
			ownerId: teacher!.id,
			title: 'Linear algebra',
			subject: 'Mathematics'
		});
		const skill = await createSkill(db, {
			courseId: course.id,
			slug: 'eigenpairs',
			name: 'Compute eigenpairs',
			kind: 'procedural',
			status: 'approved'
		});
		const template = await createItemTemplate(db, {
			courseId: course.id,
			answerType: 'math',
			purpose: 'check',
			promptTemplateMd: 'Compute an eigenvalue of $A$.',
			checkerSpec: { schema_version: 1, primitive: 'eigenpairs' },
			skills: [{ skillId: skill.id, role: 'primary' }]
		});
		const created = await createItem(db, {
			templateId: template.id,
			variantKey: 'a',
			promptMd: 'Compute an eigenvalue of $A = \\begin{pmatrix}2&0\\\\0&3\\end{pmatrix}$.',
			expected: { schema_version: 1, value: 2 },
			checkerSpec: { schema_version: 1, primitive: 'eigenpairs' },
			referenceSolutionMd: 'The diagonal entries are the eigenvalues.',
			status: 'active'
		});

		// What the browser gets before the verdict has none of the key.
		const client = await findClientItem(db, created.id);
		expect(JSON.stringify(client)).not.toContain('diagonal entries');
		expect(JSON.stringify(client)).not.toContain('"expected"');

		const session = await startStudySession(db, {
			userId: learner!.id,
			courseId: course.id,
			mode: 'check'
		});
		const attempt = await createAttempt(db, {
			userId: learner!.id,
			courseId: course.id,
			itemId: created.id,
			studySessionId: session.id,
			mode: 'check',
			answer: { schema_version: 1, value: '3' },
			modality: 'math',
			confidence: 4
		});
		expect(attempt.outcome).toBe('pending');

		// A wrong answer judged by the checker, and an AI assessment that disagrees with it.
		await addVerdict(db, {
			attemptId: attempt.id,
			source: 'ai',
			outcome: 'correct',
			engineVersion: 'ai-1'
		});
		await addVerdict(db, {
			attemptId: attempt.id,
			source: 'cas',
			outcome: 'incorrect',
			score: 0,
			engineVersion: 'cas-1.0.0',
			detail: { schema_version: 1, reason: 'not an eigenvalue' }
		});
		await addFeedback(db, {
			attemptId: attempt.id,
			bodyMd: 'Check the characteristic polynomial.'
		});

		const { attempt: resolved, resolution } = await resolveAttempt(db, attempt.id, {
			grade: (r) => (r.outcome === 'correct' ? 3 : 1)
		});
		expect(resolution).toMatchObject({ outcome: 'incorrect', source: 'cas', conflict: false });
		expect(resolved).toMatchObject({
			outcome: 'incorrect',
			outcomeSource: 'cas',
			fsrsGrade: 1,
			policyVersion: CURRENT_POLICY_VERSION
		});

		const stored = await findAttempt(db, attempt.id);
		expect(stored?.outcome).toBe('incorrect');
		const ended = await endStudySession(db, session.id, { finished: true });
		expect(ended?.finishedAt).toBeInstanceOf(Date);
	});
});
