import { describe, expect, it } from 'vitest';
import { buildPath, chestAfter, testOutNodes, testOutSkills, type PathUnitInput } from './build';
import { deriveUnits, matchUnits, validateUnits, type UnitSkill } from './units';

const skills = (...slugs: string[]): UnitSkill[] => slugs.map((slug) => ({ id: slug, slug }));
const ids = (units: { skillIds: readonly string[] }[]) => units.map((unit) => unit.skillIds);

describe('deriveUnits', () => {
	it('puts every skill after the skills it requires, then goes by course order and slug', () => {
		const list: UnitSkill[] = [
			{ id: 'c', slug: 'c' },
			{ id: 'b', slug: 'b', order: 2 },
			{ id: 'a', slug: 'a', order: 3 },
			{ id: 'd', slug: 'd' }
		];
		// b requires d: d is a root, b sits one level up.
		const units = deriveUnits(list, [{ from: 'd', to: 'b' }]);
		expect(ids(units)).toEqual([['a', 'c', 'd', 'b']]);
		expect(units[0]!.titleSkillId).toBe('a');
	});

	it('cuts the skills into even units of up to the size and keeps prerequisites first', () => {
		const list = skills('a', 'b', 'c', 'd', 'e', 'f', 'g');
		// A chain g -> f -> e: e comes last.
		const units = deriveUnits(list, [
			{ from: 'g', to: 'f' },
			{ from: 'f', to: 'e' }
		]);
		expect(ids(units)).toEqual([
			['a', 'b', 'c', 'd'],
			['g', 'f', 'e']
		]);
		expect(validateUnits(units, list, [])).toEqual([]);
		expect(ids(deriveUnits(skills('a', 'b', 'c', 'd', 'e'), [], 2))).toEqual([
			['a', 'b'],
			['c', 'd'],
			['e']
		]);
	});

	it('gives nothing for no skills and ignores edges to unknown skills', () => {
		expect(deriveUnits([], [])).toEqual([]);
		expect(ids(deriveUnits(skills('a'), [{ from: 'x', to: 'a' }]))).toEqual([['a']]);
	});

	it('passes its own validation on a larger graph', () => {
		const list = skills(...Array.from({ length: 40 }, (_, index) => `s${index}`));
		const requires = list.slice(1).map((skill, index) => ({
			from: `s${(index * 7) % (index + 1)}`,
			to: skill.id
		}));
		const units = deriveUnits(list, requires);
		expect(units.every((unit) => unit.skillIds.length <= 6)).toBe(true);
		expect(validateUnits(units, list, requires)).toEqual([]);
	});
});

describe('validateUnits', () => {
	const list = skills('a', 'b', 'c', 'd');
	const requires = [{ from: 'a', to: 'c' }];

	it('accepts every skill once in prerequisite order', () => {
		expect(
			validateUnits([{ skillIds: ['a', 'b'] }, { skillIds: ['c', 'd'] }], list, requires)
		).toEqual([]);
	});

	it('names missing, doubled and unknown skills', () => {
		const codes = validateUnits([{ skillIds: ['a', 'b'] }, { skillIds: ['b', 'x'] }], list, []).map(
			(error) => [error.code, error.skillId]
		);
		expect(codes).toEqual([
			['duplicate', 'b'],
			['unknown', 'x'],
			['missing', 'c'],
			['missing', 'd']
		]);
	});

	it('refuses a prerequisite in a later unit or later in the same unit', () => {
		const later = validateUnits(
			[{ skillIds: ['c', 'b'] }, { skillIds: ['a', 'd'] }],
			list,
			requires
		);
		expect(later.map((error) => [error.code, error.unit, error.skillId])).toEqual([
			['order', 0, 'c']
		]);
		const inside = validateUnits(
			[{ skillIds: ['c', 'a'] }, { skillIds: ['b', 'd'] }],
			list,
			requires
		);
		expect(inside.map((error) => error.code)).toEqual(['order']);
	});

	it('keeps units between 2 and 10 skills', () => {
		const many = skills(...Array.from({ length: 12 }, (_, index) => `s${index}`));
		const errors = validateUnits(
			[{ skillIds: many.slice(0, 11).map((skill) => skill.id) }, { skillIds: ['s11'] }],
			many,
			[]
		);
		expect(errors.map((error) => [error.code, error.unit])).toEqual([
			['size', 0],
			['size', 1]
		]);
		expect(validateUnits([{ skillIds: ['a'] }], skills('a'), [])).toEqual([]);
	});
});

describe('matchUnits', () => {
	const old = [
		{ id: 'u1', skillIds: ['a', 'b', 'c'] },
		{ id: 'u2', skillIds: ['d', 'e'] },
		{ id: 'u3', skillIds: ['f'] }
	];

	it('keeps the id of the earlier unit that shares the most skills', () => {
		// The skills move around: d and e now lead the first unit, a to c the second.
		expect(
			matchUnits(old, [
				{ skillIds: ['d', 'e', 'a'] },
				{ skillIds: ['b', 'c'] },
				{ skillIds: ['x'] }
			])
		).toEqual(['u2', 'u1', null]);
	});

	it('takes an earlier unit once, the first new unit winning a tie', () => {
		expect(matchUnits(old, [{ skillIds: ['a', 'd'] }, { skillIds: ['b', 'e'] }])).toEqual([
			'u1',
			'u2'
		]);
		expect(matchUnits(old.slice(0, 1), [{ skillIds: ['a'] }, { skillIds: ['b'] }])).toEqual([
			'u1',
			null
		]);
	});

	it('keeps every id when nothing changes and none when nothing was there', () => {
		expect(matchUnits(old, old)).toEqual(['u1', 'u2', 'u3']);
		expect(matchUnits([], [{ skillIds: ['a'] }])).toEqual([null]);
	});
});

const unit = (id: string, position: number, skillIds: string[]): PathUnitInput => ({
	id,
	position,
	title: `Unit ${position}`,
	summary: null,
	skillIds
});

const keysOf = (skill: string) => [
	`skill:${skill}:intro`,
	`skill:${skill}:practice-1`,
	`skill:${skill}:practice-2`,
	`skill:${skill}:check`
];

/**
 * The path when the skills in `ready` have tasks for each of their lessons: their nodes are ready,
 * and the review of every unit that holds one of them.
 */
const build = (input: {
	units: PathUnitInput[];
	passes: ReadonlySet<string>;
	ready: ReadonlySet<string>;
}) =>
	buildPath({
		units: input.units,
		passes: input.passes,
		readyNodes: new Set(
			input.units.flatMap((entry) => {
				const ready = entry.skillIds.filter((id) => input.ready.has(id));
				return [...ready.flatMap(keysOf), ...(ready.length > 0 ? [`unit:${entry.id}:review`] : [])];
			})
		)
	});

describe('buildPath', () => {
	const units = [unit('u1', 1, ['a', 'b', 'c']), unit('u2', 2, ['d', 'e']), unit('u3', 3, ['f'])];
	const everything = new Set(['a', 'b', 'c', 'd', 'e', 'f']);

	it('orders four lessons per skill, the chest after the middle check and the review last', () => {
		const [first, second, third] = build({ units, passes: new Set(), ready: everything });
		expect(first!.nodes.map((node) => node.key)).toEqual([
			...keysOf('a'),
			...keysOf('b'),
			'unit:u1:chest',
			...keysOf('c'),
			'unit:u1:review'
		]);
		expect(second!.nodes.map((node) => node.key)).toEqual([
			...keysOf('d'),
			'unit:u2:chest',
			...keysOf('e'),
			'unit:u2:review'
		]);
		expect(third!.nodes.map((node) => node.key)).toEqual([
			...keysOf('f'),
			'unit:u3:chest',
			'unit:u3:review'
		]);
		expect(first!.nodes.slice(0, 4).map((node) => [node.kind, node.lesson])).toEqual([
			['intro', null],
			['practice', 1],
			['practice', 2],
			['check', null]
		]);
		expect(first!.nodes[8]).toMatchObject({ kind: 'chest', unitId: 'u1', skillId: null });
		expect([chestAfter(1), chestAfter(2), chestAfter(3), chestAfter(4)]).toEqual([0, 0, 1, 1]);
	});

	it('makes the first open node current and locks everything after it', () => {
		const path = build({ units, passes: new Set(), ready: everything });
		const states = path.flatMap((unit) => unit.nodes.map((node) => node.state));
		expect(states[0]).toBe('current');
		expect(states.slice(1).every((state) => state === 'locked')).toBe(true);
		expect(path.map((unit) => [unit.state, unit.testOut])).toEqual([
			['current', false],
			['locked', true],
			['locked', true]
		]);
	});

	it('moves on with every pass and marks a finished unit done', () => {
		const passes = new Set(path0Keys());
		const path = build({ units, passes, ready: everything });
		expect(path[0]!.state).toBe('done');
		expect(path[0]!.nodes.every((node) => node.state === 'done')).toBe(true);
		expect(path[1]!.nodes[0]).toMatchObject({ key: 'skill:d:intro', state: 'current' });
		expect(path.map((unit) => unit.state)).toEqual(['done', 'current', 'locked']);
	});

	it('lets nodes of a skill without tasks prepare without blocking', () => {
		const path = build({ units, passes: new Set(), ready: new Set(['b', 'c', 'e']) });
		const first = path[0]!.nodes;
		expect(first.slice(0, 4).every((node) => node.state === 'preparing')).toBe(true);
		expect(first[4]).toMatchObject({ key: 'skill:b:intro', state: 'current' });
		// The chest and review of a unit with one ready skill are open.
		expect(path[0]!.nodes.find((node) => node.kind === 'chest')!.state).toBe('locked');
		// The third unit has no ready skill: all of it prepares and it offers no test-out.
		expect(path[2]!.nodes.every((node) => node.state === 'preparing')).toBe(true);
		expect(path[2]!.testOut).toBe(false);
		expect(path[1]!.testOut).toBe(true);
	});

	it('prepares each lesson node on its own, and the chest only while every lesson of its unit does', () => {
		const one = [unit('u1', 1, ['a', 'b'])];
		// a has no task its introduction would serve yet, but tasks for its practice and check.
		const path = buildPath({
			units: one,
			passes: new Set(),
			readyNodes: new Set(['skill:a:practice-1', 'skill:a:practice-2', 'skill:a:check'])
		});
		expect(path[0]!.nodes.map((node) => [node.key, node.state])).toEqual([
			['skill:a:intro', 'preparing'],
			['skill:a:practice-1', 'current'],
			['skill:a:practice-2', 'locked'],
			['skill:a:check', 'locked'],
			['unit:u1:chest', 'locked'],
			...keysOf('b').map((key) => [key, 'preparing']),
			['unit:u1:review', 'preparing']
		]);
		const nothing = buildPath({ units: one, passes: new Set(), readyNodes: new Set() });
		expect(nothing[0]!.nodes.every((node) => node.state === 'preparing')).toBe(true);
		// Only the review has tasks: the chest opens before it.
		const review = buildPath({
			units: one,
			passes: new Set(),
			readyNodes: new Set(['unit:u1:review'])
		});
		expect(review[0]!.nodes.filter((node) => node.state !== 'preparing').map((n) => n.key)).toEqual(
			['unit:u1:chest', 'unit:u1:review']
		);
		// A passed lesson keeps the chest open after its tasks are gone.
		const passed = buildPath({
			units: one,
			passes: new Set(['skill:a:intro']),
			readyNodes: new Set()
		});
		expect(passed[0]!.nodes[4]).toMatchObject({ kind: 'chest', state: 'current' });
	});

	it('has no current node when nothing has a task yet', () => {
		const path = build({ units, passes: new Set(), ready: new Set() });
		expect(path.flatMap((unit) => unit.nodes).every((node) => node.state === 'preparing')).toBe(
			true
		);
		expect(path.map((unit) => [unit.state, unit.testOut])).toEqual([
			['locked', false],
			['locked', false],
			['locked', false]
		]);
	});

	it('keeps a passed node done even when its skill has no task any more', () => {
		const path = build({ units, passes: new Set(['skill:a:intro']), ready: new Set(['b']) });
		expect(path[0]!.nodes[0]!.state).toBe('done');
		expect(path[0]!.nodes[1]!.state).toBe('preparing');
		expect(path[0]!.nodes[4]!.state).toBe('current');
	});

	it('follows the positions of the units, not the order of the list', () => {
		const path = build({
			units: [unit('u2', 2, ['d', 'e']), unit('u1', 1, ['a', 'b', 'c'])],
			passes: new Set(),
			ready: everything
		});
		expect(path.map((unit) => unit.id)).toEqual(['u1', 'u2']);
	});

	function path0Keys() {
		return build({ units, passes: new Set(), ready: everything })[0]!.nodes.map((node) => node.key);
	}
});

describe('test-out', () => {
	const units = [unit('u1', 1, ['a', 'b']), unit('u2', 2, ['c', 'd']), unit('u3', 3, ['e', 'f'])];
	const ready = new Set(['a', 'b', 'c', 'd', 'e', 'f']);

	it('passes every node before the target that is not done', () => {
		const passes = new Set(['skill:a:intro', 'skill:a:practice-1']);
		const path = build({ units, passes, ready });
		const keys = testOutNodes(path, 'u3');
		expect(keys).not.toContain('skill:a:intro');
		expect(keys).toContain('skill:a:practice-2');
		expect(keys).toContain('unit:u2:review');
		expect(keys).not.toContain('skill:e:intro');
		// Two units of two skills: 4 lessons each, a chest and a review; two of them passed.
		expect(keys).toHaveLength(2 * 10 - 2);
		// After recording them, the first node of the target is current.
		const after = build({ units, passes: new Set([...passes, ...keys]), ready });
		expect(after[2]!.nodes[0]!.state).toBe('current');
		expect(after.map((unit) => unit.state)).toEqual(['done', 'done', 'current']);
	});

	it('records no node of a skill without tasks: it was not asked about and stays open', () => {
		const path = build({
			units: [unit('u1', 1, ['a', 'x']), unit('u2', 2, ['c'])],
			passes: new Set(),
			ready: new Set(['a', 'c'])
		});
		const keys = testOutNodes(path, 'u2');
		expect(keys.filter((key) => key.includes(':x:'))).toEqual([]);
		expect(keys).toEqual([...keysOf('a'), 'unit:u1:chest', 'unit:u1:review']);
		const after = build({
			units: [unit('u1', 1, ['a', 'x']), unit('u2', 2, ['c'])],
			passes: new Set(keys),
			ready: new Set(['a', 'c'])
		});
		expect(
			after[0]!.nodes.filter((node) => node.skillId === 'x').map((node) => node.state)
		).toEqual(Array(4).fill('preparing'));
		expect(after[1]!.nodes[0]!.state).toBe('current');
		// Nothing to record for a unit that is not after the current one.
		expect(testOutNodes(after, 'u1')).toEqual([]);
	});

	it('asks about the skills from the current unit up to the one before the target', () => {
		const path = build({ units, passes: new Set(), ready });
		expect(testOutSkills(path, 'u3')).toEqual(['a', 'b', 'c', 'd']);
		expect(testOutSkills(path, 'u2')).toEqual(['a', 'b']);
		expect(testOutSkills(path, 'u1')).toEqual([]);
		expect(testOutSkills(path, 'nope')).toEqual([]);
		expect(testOutNodes(path, 'nope')).toEqual([]);
		const second = build({
			units,
			passes: new Set(path[0]!.nodes.map((node) => node.key)),
			ready
		});
		expect(testOutSkills(second, 'u3')).toEqual(['c', 'd']);
	});
});
