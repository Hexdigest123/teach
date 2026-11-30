import {
	createCourseWithOwner,
	skill,
	skillEdge,
	sourceDocument,
	sourceTask,
	sourceTaskSkill,
	user,
	type Db
} from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { eq } from 'drizzle-orm';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findCycle } from './cycle';
import { addEdge, approveAll, deleteSkill, mergeSkills, removeEdge, renameSkill } from './ops';
import { applyGraphEdit, loadGraph, moveSkillDataOnMerge, newUuids, saveGraph } from './store';
import type { Graph, GraphSkill } from './types';

let database: TestDatabase;
let db: Db;
let counter = 0;

beforeAll(async () => {
	database = await createTestDatabase();
	db = database.db;
});
afterAll(async () => {
	await database.drop();
});

async function newCourse(names: string[]) {
	const [owner] = await db
		.insert(user)
		.values({ name: 'Owner', email: `graph${++counter}@example.org` })
		.returning();
	const course = await createCourseWithOwner(db, { ownerId: owner!.id, title: 'Graph' });
	const ids = await newUuids(db, names.length);
	const skills: GraphSkill[] = names.map((name, i) => ({
		id: ids[i]!,
		slug: name.toLowerCase(),
		name,
		descriptionMd: '',
		kind: 'procedural',
		targetLevel: 'apply',
		status: 'draft',
		chunkIds: ['11111111-1111-4111-8111-111111111111']
	}));
	const empty: Graph = { skills: [], edges: [] };
	await db.transaction((tx) => saveGraph(tx, course.id, empty, { skills, edges: [] }));
	return { course, ids, skills };
}

describe('the stored graph', () => {
	it('is written and read back as it was', async () => {
		const { course, ids } = await newCourse(['A', 'B', 'C']);
		const first = await applyGraphEdit(db, course.id, (g) =>
			addEdge(g, { from: ids[0]!, to: ids[1]!, type: 'requires', rationale: 'because' })
		);
		expect(first.ok).toBe(true);
		const graph = await loadGraph(db, course.id);
		expect(graph.skills.map((s) => s.name)).toEqual(['A', 'B', 'C']);
		expect(graph.edges).toEqual([
			{ from: ids[0], to: ids[1], type: 'requires', rationale: 'because' }
		]);
	});

	it('changes nothing when an edit is refused', async () => {
		const { course, ids } = await newCourse(['A', 'B']);
		await applyGraphEdit(db, course.id, (g) =>
			addEdge(g, { from: ids[0]!, to: ids[1]!, type: 'requires' })
		);
		const before = await loadGraph(db, course.id);
		const refused = await applyGraphEdit(db, course.id, (g) =>
			addEdge(g, { from: ids[1]!, to: ids[0]!, type: 'requires' })
		);
		expect(refused).toMatchObject({ ok: false, error: { code: 'would_create_cycle' } });
		expect(await loadGraph(db, course.id)).toEqual(before);
		expect(await applyGraphEdit(db, course.id, (g) => renameSkill(g, ids[0]!, 'B'))).toMatchObject({
			ok: false,
			error: { code: 'name_taken' }
		});
	});

	it('lets only one of two edits that together would make a circle through', async () => {
		const { course, ids } = await newCourse(['A', 'B']);
		const results = await Promise.all([
			applyGraphEdit(db, course.id, (g) =>
				addEdge(g, { from: ids[0]!, to: ids[1]!, type: 'requires' })
			),
			applyGraphEdit(db, course.id, (g) =>
				addEdge(g, { from: ids[1]!, to: ids[0]!, type: 'requires' })
			)
		]);
		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(findCycle(await loadGraph(db, course.id))).toBeUndefined();
	});

	it('moves the tasks mapped to a merged skill and the exam weight to the skill that is kept', async () => {
		const { course, ids } = await newCourse(['A', 'B']);
		await db.update(skill).set({ examWeight: 0.25 }).where(eq(skill.id, ids[0]!));
		await db.update(skill).set({ examWeight: 0.5 }).where(eq(skill.id, ids[1]!));
		const [document] = await db
			.insert(sourceDocument)
			.values({
				courseId: course.id,
				kind: 'sheet',
				filename: 'a.md',
				mime: 'text/markdown',
				bytes: 1,
				sha256: 'a'.repeat(64),
				storageKey: 'k'
			})
			.returning();
		const [task] = await db
			.insert(sourceTask)
			.values({
				documentId: document!.id,
				courseId: course.id,
				ordinal: 1,
				label: '1',
				promptMd: 'p',
				pageFrom: 1,
				pageTo: 1
			})
			.returning();
		await db
			.insert(sourceTaskSkill)
			.values({ sourceTaskId: task!.id, skillId: ids[1]!, role: 'primary', share: 1 });
		const merged = await applyGraphEdit(db, course.id, (g) => mergeSkills(g, ids[0]!, [ids[1]!]), {
			onRemoved: moveSkillDataOnMerge(ids[0]!)
		});
		expect(merged.ok).toBe(true);
		const mapping = await db.select().from(sourceTaskSkill);
		expect(mapping.filter((m) => m.sourceTaskId === task!.id).map((m) => m.skillId)).toEqual([
			ids[0]
		]);
		const [kept] = await db.select().from(skill).where(eq(skill.id, ids[0]!));
		expect(kept!.examWeight).toBeCloseTo(0.75);
	});

	it('approves a draft, retires an approved skill that is deleted and marks edges between approved skills', async () => {
		const { course, ids } = await newCourse(['A', 'B', 'C']);
		await applyGraphEdit(db, course.id, (g) =>
			addEdge(g, { from: ids[0]!, to: ids[1]!, type: 'requires' })
		);
		await applyGraphEdit(db, course.id, (g) =>
			addEdge(g, { from: ids[1]!, to: ids[2]!, type: 'requires' })
		);
		expect((await applyGraphEdit(db, course.id, approveAll)).ok).toBe(true);
		const edges = await db.select().from(skillEdge).where(eq(skillEdge.courseId, course.id));
		expect(edges.every((e) => e.status === 'approved')).toBe(true);
		await applyGraphEdit(db, course.id, (g) => deleteSkill(g, ids[2]!));
		const graph = await loadGraph(db, course.id);
		expect(graph.skills.find((s) => s.id === ids[2])?.status).toBe('retired');
		expect(graph.edges).toHaveLength(1);
		expect(
			await applyGraphEdit(db, course.id, (g) =>
				removeEdge(g, { from: ids[0]!, to: ids[1]!, type: 'requires' })
			)
		).toMatchObject({ ok: true });
	});

	// The exit criterion once more, in the real database: whatever is stored is acyclic.
	it('never holds a circle after random edits through the stored graph', async () => {
		const { course, ids } = await newCourse(['A', 'B', 'C', 'D', 'E']);
		const op = fc.oneof(
			fc.record({
				kind: fc.constant('add' as const),
				from: fc.integer({ min: 0, max: 4 }),
				to: fc.integer({ min: 0, max: 4 })
			}),
			fc.record({
				kind: fc.constant('merge' as const),
				keep: fc.integer({ min: 0, max: 4 }),
				drop: fc.integer({ min: 0, max: 4 })
			}),
			fc.record({
				kind: fc.constant('remove' as const),
				from: fc.integer({ min: 0, max: 4 }),
				to: fc.integer({ min: 0, max: 4 })
			})
		);
		await fc.assert(
			fc.asyncProperty(fc.array(op, { maxLength: 25 }), async (steps) => {
				for (const step of steps) {
					await applyGraphEdit(db, course.id, (g) =>
						step.kind === 'add'
							? addEdge(g, { from: ids[step.from]!, to: ids[step.to]!, type: 'requires' })
							: step.kind === 'remove'
								? removeEdge(g, { from: ids[step.from]!, to: ids[step.to]!, type: 'requires' })
								: mergeSkills(g, ids[step.keep]!, [ids[step.drop]!])
					);
					expect(findCycle(await loadGraph(db, course.id))).toBeUndefined();
				}
			}),
			{ numRuns: 8 }
		);
	}, 60_000);
});
