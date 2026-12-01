import {
	applyChestXp,
	createCourse,
	createItem,
	createItemTemplate,
	createSkill,
	getGameState,
	listPathPasses,
	rebuildGame,
	recordPathPasses,
	replaceUnits,
	schema,
	type Db
} from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { derivedUnitId, loadPath, nodeByKey, pathUnits } from './load.ts';

// The lesson path at the level of the database: a course nobody has grouped into units yet gets a
// derived path at once, a pass moves the current node on, and stored units take over when there
// are some. A skill without an active task stays in preparation.

describe('the lesson path of a learner', () => {
	let database: TestDatabase;
	let db: Db;
	let learnerId: string;
	let courseId: string;
	/** Fractions, then adding fractions (requires it), then a skill with no task a lesson serves. */
	let skillIds: { fractions: string; adding: string; waiting: string };

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		const [owner] = await db
			.insert(schema.user)
			.values({ name: 'Owner', email: 'path-owner@example.org' })
			.returning();
		const [learner] = await db
			.insert(schema.user)
			.values({ name: 'Learner', email: 'path-learner@example.org' })
			.returning();
		learnerId = learner.id;
		courseId = (await createCourse(db, { ownerId: owner.id, title: 'Fractions' })).id;
		const make = (slug: string, name: string) =>
			createSkill(db, { courseId, slug, name, status: 'approved' });
		const adding = await make('add-fractions', 'Add fractions');
		const fractions = await make('read-fractions', 'Read fractions');
		const waiting = await make('compare-fractions', 'Compare fractions');
		skillIds = { fractions: fractions.id, adding: adding.id, waiting: waiting.id };
		await db.insert(schema.skillEdge).values({
			courseId,
			fromSkillId: fractions.id,
			toSkillId: adding.id,
			type: 'requires',
			status: 'approved'
		});
		// The skill in preparation has a task, but one held out for a mock exam: no lesson serves it.
		for (const [skill, heldout] of [
			[fractions, false],
			[adding, false],
			[waiting, true]
		] as const) {
			const template = await createItemTemplate(db, {
				courseId,
				answerType: 'choice',
				promptTemplateMd: `About ${skill.name}`,
				skills: [{ skillId: skill.id, role: 'primary' }]
			});
			await createItem(db, {
				templateId: template.id,
				variantKey: 'v1',
				promptMd: `About ${skill.name}`,
				expected: { schema_version: 1, correct: ['yes'] },
				checkerSpec: { schema_version: 1, primitive: 'key' },
				choices: {
					schema_version: 1,
					options: [
						{ id: 'yes', text_md: 'Yes' },
						{ id: 'no', text_md: 'No' }
					]
				},
				status: 'active',
				heldout
			});
		}
	});
	afterAll(async () => {
		await database.drop();
	});

	it('derives one unit in prerequisite order with one current node, and moves on after a pass', async () => {
		const path = await loadPath(db, learnerId, courseId);
		expect(path.courseId).toBe(courseId);
		// The roots by slug (compare, read), then the skill that requires one of them.
		expect(path.units.map((unit) => [unit.id, unit.position, unit.title, unit.skillIds])).toEqual([
			[
				derivedUnitId(skillIds.waiting),
				1,
				'Compare fractions',
				[skillIds.waiting, skillIds.fractions, skillIds.adding]
			]
		]);
		const nodes = path.units[0].nodes;
		expect(nodes.filter((node) => node.state === 'current')).toHaveLength(1);
		// The skill without a task prepares and does not block.
		expect(nodes.slice(0, 4).map((node) => node.state)).toEqual(Array(4).fill('preparing'));
		const intro = `skill:${skillIds.fractions}:intro`;
		expect(path.current).toBe(intro);
		expect(nodeByKey(path, intro)).toMatchObject({
			kind: 'intro',
			label: 'Read fractions',
			state: 'current'
		});
		expect(nodeByKey(path, `unit:${path.units[0].id}:review`)).toMatchObject({
			label: 'Compare fractions',
			state: 'locked'
		});
		expect(nodeByKey(path, 'skill:nope:intro')).toBeUndefined();

		expect(
			await recordPathPasses(db, learnerId, courseId, [
				{ nodeKey: intro, kind: 'lesson', sessionId: null },
				{ nodeKey: intro, kind: 'lesson', sessionId: null }
			])
		).toEqual([intro]);
		const after = await loadPath(db, learnerId, courseId);
		expect(nodeByKey(after, intro)?.state).toBe('done');
		expect(after.current).toBe(`skill:${skillIds.fractions}:practice-1`);
		// Before the pass, the path was as it was.
		const before = await loadPath(db, learnerId, courseId, new Date(0));
		expect(before.current).toBe(intro);
	});

	it('walks the stored units once the course has some, keeping what was passed of the derived ones', async () => {
		// The learner opened the chest of the derived unit; it paid its XP once.
		const shown = (await loadPath(db, learnerId, courseId)).units;
		const chest = `unit:${derivedUnitId(skillIds.waiting)}:chest`;
		await recordPathPasses(db, learnerId, courseId, [
			{ nodeKey: chest, kind: 'chest', sessionId: null }
		]);
		expect(await applyChestXp(db, learnerId, courseId, chest)).toBeGreaterThan(0);
		const xp = (await getGameState(db, learnerId))!.xpTotal;

		const units = await replaceUnits(
			db,
			courseId,
			[
				{ title: 'Basics', summary: 'Reading', skillIds: [skillIds.fractions, skillIds.waiting] },
				{ title: 'Sums', skillIds: [skillIds.adding] }
			],
			'model',
			shown
		);
		// The chest went to the unit with most of the derived unit's skills: still open, paid once.
		const moved = `unit:${units[0].id}:chest`;
		expect((await listPathPasses(db, learnerId, courseId)).map((pass) => pass.nodeKey)).toContain(
			moved
		);
		expect(nodeByKey(await loadPath(db, learnerId, courseId), moved)?.state).toBe('done');
		expect(await applyChestXp(db, learnerId, courseId, moved)).toBe(0);
		await rebuildGame(db, learnerId, { facts: { due: new Set(), introducible: new Set() } });
		expect((await getGameState(db, learnerId))!.xpTotal).toBe(xp);

		expect(units.map((unit) => [unit.position, unit.title, unit.source])).toEqual([
			[1, 'Basics', 'model'],
			[2, 'Sums', 'model']
		]);
		await expect(
			replaceUnits(
				db,
				courseId,
				[{ title: 'Twice', skillIds: [skillIds.adding, skillIds.adding] }],
				'model'
			)
		).rejects.toThrow('more than one unit');

		const path = await loadPath(db, learnerId, courseId);
		expect(path.units.map((unit) => [unit.id, unit.title, unit.summary, unit.state])).toEqual([
			[units[0].id, 'Basics', 'Reading', 'current'],
			[units[1].id, 'Sums', null, 'locked']
		]);
		expect(path.current).toBe(`skill:${skillIds.fractions}:practice-1`);
		expect(path.units[1].testOut).toBe(true);
	});

	it('keeps the unit ids and their chests through a regrouping', async () => {
		const before = await listUnitsOf();
		const regrouped = await replaceUnits(
			db,
			courseId,
			[
				{ title: 'Reading', skillIds: [skillIds.waiting] },
				{ title: 'Everything else', skillIds: [skillIds.fractions, skillIds.adding] }
			],
			'model'
		);
		// Basics shares its skill "read" with the second unit and "compare" with the first: the
		// first new unit takes it (a tie goes to the earlier one), Sums goes on in the second.
		expect(regrouped.map((unit) => [unit.id, unit.position, unit.title])).toEqual([
			[before[0], 1, 'Reading'],
			[before[1], 2, 'Everything else']
		]);
		const path = await loadPath(db, learnerId, courseId);
		expect(nodeByKey(path, `unit:${before[0]}:chest`)?.state).toBe('done');
	});

	it('holds one skill per place of a unit', async () => {
		const [first] = await listUnitsOf();
		// The first unit has its skill at place 1: a second skill there is refused.
		await expect(
			db.insert(schema.unitSkill).values({ unitId: first, skillId: skillIds.adding, position: 1 })
		).rejects.toThrow();
	});

	it('derives the whole course when a skill approved later is required by a stored one', () => {
		const skills = ['a', 'b', 'r'].map((id) => ({ id, slug: id, name: id.toUpperCase() }));
		const stored = [{ id: 'u1', title: 'U1', summary: null, skillIds: ['a', 'b'] }];
		// b requires r, which no stored unit holds: appended after b, it would come too late.
		const requires = [{ from: 'r', to: 'b' }];
		expect(pathUnits(stored, skills, requires).map((unit) => [unit.id, unit.skillIds])).toEqual([
			['derived-a', ['a', 'r', 'b']]
		]);
		// A later skill nobody stored needs is appended, and a small unit left over is kept.
		expect(
			pathUnits(stored, skills, [{ from: 'b', to: 'r' }]).map((unit) => [unit.id, unit.skillIds])
		).toEqual([
			['u1', ['a', 'b']],
			['derived-r', ['r']]
		]);
	});

	const listUnitsOf = async () =>
		(await loadPath(db, learnerId, courseId)).units.map((unit) => unit.id);
});
