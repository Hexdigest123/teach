import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCourseWithOwner } from './queries/course-member';
import { violatedConstraint } from './queries/errors';
import {
	chunksForDrafting,
	correctPage,
	nearestChunks,
	pageCounts,
	reviewChunks,
	reviewPages,
	reviewTasks,
	saveChunks,
	saveMappingAndWeights,
	savePages,
	saveTasks,
	tasksForMapping,
	type NewChunk
} from './queries/ingest';
import { insertSourceDocument } from './queries/source-document';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

const dimension = schema.EMBEDDING_DIMENSIONS;
const unit = (index: number): number[] => {
	const vector = new Array<number>(dimension).fill(0);
	vector[index] = 1;
	return vector;
};
const hex = (n: number) => n.toString(16).padStart(64, '0');

describe('the tables of the ingestion pipeline', () => {
	let database: TestDatabase;
	let db: TestDatabase['db'];
	let counter = 0;

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
	});
	afterAll(async () => {
		await database.drop();
	});

	async function newCourse() {
		const [owner] = await db
			.insert(schema.user)
			.values({ name: 'Owner', email: `ingest${++counter}@example.org` })
			.returning();
		const course = await createCourseWithOwner(db, { ownerId: owner!.id, title: 'Linear algebra' });
		const add = async (
			kind: 'lecture' | 'sheet' | 'exam',
			examRole: 'mock' | 'calibration' | 'practice' | null = null
		) =>
			(
				await insertSourceDocument(db, {
					courseId: course.id,
					kind,
					examRole,
					filename: `${kind}-${++counter}.md`,
					mime: 'text/markdown',
					bytes: 10,
					sha256: hex(++counter),
					storageKey: `courses/${course.id}/sources/${hex(counter)}/original.md`,
					uploadedBy: owner!.id
				})
			).document;
		return { course, owner: owner!, add };
	}

	const chunk = (ordinal: number, text: string, embedding: number[] | null = null): NewChunk => ({
		ordinal,
		pageFrom: 1,
		pageTo: 1,
		kind: 'text',
		contentMd: text,
		contentHash: `hash-${text}`,
		embedding
	});

	it('keeps the ids of chunks whose text is unchanged, and their embedding', async () => {
		const { course, add } = await newCourse();
		const document = await add('lecture');
		await saveChunks(db, document, [chunk(1, 'one', unit(0)), chunk(2, 'two', unit(1))]);
		const first = await reviewChunks(db, course.id, 'owner');
		await saveChunks(db, document, [chunk(1, 'one', unit(5)), chunk(2, 'two changed', unit(2))]);
		const second = await reviewChunks(db, course.id, 'owner');
		expect(second.map((c) => c.id)).toEqual(first.map((c) => c.id));
		expect(second.map((c) => c.contentMd)).toEqual(['one', 'two changed']);
		// The unchanged chunk kept its first embedding: the nearest to unit(0) is chunk one.
		const near = await nearestChunks(db, course.id, 'owner', unit(0), 1);
		expect(near[0]).toMatchObject({ contentMd: 'one' });
		expect(near[0]!.distance).toBeCloseTo(0);
		await saveChunks(db, document, [chunk(1, 'one')]);
		expect(await reviewChunks(db, course.id, 'owner')).toHaveLength(1);
	});

	it('finds the nearest chunks by cosine distance, in the course only', async () => {
		const mine = await newCourse();
		const other = await newCourse();
		const a = await mine.add('lecture');
		const b = await other.add('lecture');
		await saveChunks(db, a, [chunk(1, 'a1', unit(10)), chunk(2, 'a2', unit(11))]);
		await saveChunks(db, b, [chunk(1, 'b1', unit(10))]);
		const near = await nearestChunks(db, mine.course.id, 'owner', unit(11), 5);
		expect(near.map((c) => c.contentMd)).toEqual(['a2', 'a1']);
	});

	it('leaves a page that a person corrected when the document is parsed again', async () => {
		const { course, add } = await newCourse();
		const document = await add('lecture');
		const page = (number: number, markdown: string) => ({
			number,
			markdown,
			textLayer: null,
			confidence: 0.5,
			method: 'vision' as const,
			needsReview: true,
			imageKey: null
		});
		await savePages(db, document, [page(1, 'parsed 1'), page(2, 'parsed 2')]);
		expect(await correctPage(db, course.id, 'owner', document.id, 2, 'fixed 2')).toBe(true);
		await savePages(db, document, [page(1, 'again 1'), page(2, 'again 2')]);
		const pages = await reviewPages(db, course.id, 'owner', document.id);
		expect(pages.map((p) => p.markdown)).toEqual(['again 1', 'fixed 2']);
		expect(pages[1]).toMatchObject({
			originalMarkdown: 'parsed 2',
			corrected: true,
			needsReview: false
		});
		expect(await pageCounts(db, document.id)).toEqual({ pages: 2, needingReview: 1, corrected: 1 });
	});

	// Exit criterion of M4: mock-exam content appears in no review-facing query, for any role.
	it('shows the held-out exam to nobody, and the other exams to those who build the course', async () => {
		const { course, owner, add } = await newCourse();
		const [editor, learner] = await Promise.all(
			['Editor', 'Learner'].map(async (name) => {
				const [row] = await db
					.insert(schema.user)
					.values({ name, email: `${name.toLowerCase()}${++counter}@example.org` })
					.returning();
				return row!;
			})
		);
		await db.insert(schema.courseMember).values([
			{ courseId: course.id, userId: editor!.id, role: 'editor' },
			{ courseId: course.id, userId: learner!.id, role: 'learner' }
		]);
		void owner;
		const lecture = await add('lecture');
		const mock = await add('exam', 'mock');
		const practice = await add('exam', 'practice');
		const calibration = await add('exam', 'calibration');
		const secret = 'THE-MOCK-EXAM-QUESTION';
		for (const [document, text] of [
			[lecture, 'lecture text'],
			[mock, secret],
			[practice, 'practice exam text'],
			[calibration, 'calibration exam text']
		] as const) {
			await savePages(db, document, [
				{
					number: 1,
					markdown: text,
					textLayer: null,
					confidence: 1,
					method: 'direct',
					needsReview: false,
					imageKey: null
				}
			]);
			await saveChunks(db, document, [chunk(1, text, unit(3))]);
			await saveTasks(db, document, [
				{
					ordinal: 1,
					role: 'task' as const,
					parentOrdinal: null,
					label: '1',
					promptMd: text,
					solutionMd: null,
					points: 5,
					pageFrom: 1,
					pageTo: 1,
					paired: null
				}
			]);
		}

		const everything = async (role: 'owner' | 'editor' | 'learner') => {
			const pages = await Promise.all(
				[lecture, mock, practice, calibration].map((d) => reviewPages(db, course.id, role, d.id))
			);
			return JSON.stringify([
				pages,
				await reviewChunks(db, course.id, role),
				await reviewChunks(db, course.id, role, mock.id),
				await reviewTasks(db, course.id, role),
				await nearestChunks(db, course.id, role, unit(3), 50)
			]);
		};
		for (const role of ['owner', 'editor', 'learner'] as const)
			expect(await everything(role), role).not.toContain(secret);

		expect(await everything('owner')).toContain('practice exam text');
		expect(await everything('editor')).toContain('calibration exam text');
		const forLearner = await everything('learner');
		expect(forLearner).toContain('lecture text');
		expect(forLearner).not.toContain('practice exam text');
		expect(forLearner).not.toContain('calibration exam text');
		expect(await reviewPages(db, course.id, 'owner', mock.id)).toEqual([]);
		expect(await correctPage(db, course.id, 'owner', mock.id, 1, 'edited')).toBe(false);

		// The skill graph is drafted from everything but the mock exam.
		const drafting = JSON.stringify(await chunksForDrafting(db, course.id));
		expect(drafting).not.toContain(secret);
		expect(drafting).toContain('practice exam text');
		// The pipeline's own mapping sees the mock exam's tasks, which is what it is for.
		expect(JSON.stringify(await tasksForMapping(db, course.id))).toContain(secret);
	});

	it('stores sub-tasks under their parent, with the pairing consistent', async () => {
		const { course, add } = await newCourse();
		const document = await add('exam', 'practice');
		const task = (ordinal: number, parentOrdinal: number | null, solution: string | null) => ({
			ordinal,
			role: 'task' as const,
			parentOrdinal,
			label: String(ordinal),
			promptMd: 'p',
			solutionMd: solution,
			points: 2,
			pageFrom: 1,
			pageTo: 1,
			paired: solution === null ? null : ('label' as const)
		});
		await saveTasks(db, document, [task(1, null, null), task(2, 1, 'solution'), task(3, 1, null)]);
		const tasks = await reviewTasks(db, course.id, 'owner');
		expect(tasks.map((t) => t.parentId === tasks[0]!.id)).toEqual([false, true, true]);
		const ids = tasks.map((t) => t.id);
		await saveTasks(db, document, [task(1, null, null), task(2, 1, 'solution')]);
		expect((await reviewTasks(db, course.id, 'owner')).map((t) => t.id)).toEqual(ids.slice(0, 2));
		await expect(
			db.insert(schema.sourceTask).values({
				documentId: document.id,
				courseId: course.id,
				ordinal: 9,
				label: 'x',
				promptMd: 'p',
				solutionMd: 'there is a solution',
				pageFrom: 1,
				pageTo: 1
			})
		).rejects.toSatisfy((error) => violatedConstraint(error) === 'source_task_paired');
	});

	it('writes the mapping and the exam weights, one primary skill per task', async () => {
		const { course, add } = await newCourse();
		const document = await add('exam', 'mock');
		await saveTasks(db, document, [
			{
				ordinal: 1,
				role: 'task' as const,
				parentOrdinal: null,
				label: '1',
				promptMd: 'p',
				solutionMd: null,
				points: 4,
				pageFrom: 1,
				pageTo: 1,
				paired: null
			}
		]);
		const [task] = await tasksForMapping(db, course.id);
		const [a, b] = await db
			.insert(schema.skill)
			.values([
				{ courseId: course.id, slug: 'a', name: 'A' },
				{ courseId: course.id, slug: 'b', name: 'B' }
			])
			.returning();
		await saveMappingAndWeights(
			db,
			course.id,
			[
				{ sourceTaskId: task!.id, skillId: a!.id, role: 'primary', share: 0.7 },
				{ sourceTaskId: task!.id, skillId: b!.id, role: 'secondary', share: 0.3 }
			],
			new Map([[a!.id, 0.7]])
		);
		const skills = await db.select().from(schema.skill);
		expect(skills.find((s) => s.id === a!.id)!.examWeight).toBeCloseTo(0.7);
		expect(skills.find((s) => s.id === b!.id)!.examWeight).toBe(0);
		await expect(
			db
				.insert(schema.sourceTaskSkill)
				.values({ sourceTaskId: task!.id, skillId: b!.id, role: 'primary', share: 0.1 })
		).rejects.toThrow();
		// Mapping again replaces the rows instead of adding to them.
		await saveMappingAndWeights(
			db,
			course.id,
			[{ sourceTaskId: task!.id, skillId: b!.id, role: 'primary', share: 1 }],
			new Map()
		);
		expect(await db.select().from(schema.sourceTaskSkill)).toHaveLength(1);
	});

	it('refuses a self edge, a confusable edge the wrong way round and a duplicate', async () => {
		const { course } = await newCourse();
		const [a, b] = await db
			.insert(schema.skill)
			.values([
				{ courseId: course.id, slug: 'a', name: 'A' },
				{ courseId: course.id, slug: 'b', name: 'B' }
			])
			.returning();
		const [small, large] = [a!.id, b!.id].sort() as [string, string];
		const edge = (from: string, to: string, type: string) =>
			db
				.insert(schema.skillEdge)
				.values({ courseId: course.id, fromSkillId: from, toSkillId: to, type });
		const violated = (error: unknown) => violatedConstraint(error);
		await expect(edge(small, small, 'requires')).rejects.toSatisfy(
			(e) => violated(e) === 'skill_edge_not_self'
		);
		await expect(edge(large, small, 'confusable')).rejects.toSatisfy(
			(e) => violated(e) === 'skill_edge_confusable_order'
		);
		await edge(small, large, 'confusable');
		await edge(large, small, 'requires');
		await expect(edge(large, small, 'requires')).rejects.toSatisfy(
			(e) => violated(e) === 'skill_edge_unique'
		);
	});

	it('allows at most five active misconceptions per skill', async () => {
		const { course } = await newCourse();
		const [s] = await db
			.insert(schema.skill)
			.values({ courseId: course.id, slug: 's', name: 'S' })
			.returning();
		const rows = await db
			.insert(schema.misconception)
			.values(Array.from({ length: 5 }, (_, i) => ({ skillId: s!.id, label: `m${i}` })))
			.returning();
		await expect(
			db.insert(schema.misconception).values({ skillId: s!.id, label: 'sixth' })
		).rejects.toSatisfy((error: Error) =>
			String((error.cause as Error | undefined)?.message).includes('at most five')
		);
		await db
			.update(schema.misconception)
			.set({ status: 'retired' })
			.where((await import('drizzle-orm')).eq(schema.misconception.id, rows[0]!.id));
		await db.insert(schema.misconception).values({ skillId: s!.id, label: 'sixth' });
	});
});
