import { describe, expect, it } from 'vitest';
import {
	assembleSkills,
	groupStages,
	statusCounts,
	type SkillSource,
	type StoredState
} from './assemble.ts';

const skill = (id: string, selfAssessed = false): SkillSource => ({
	id,
	slug: id,
	name: `Skill ${id}`,
	kind: 'procedural',
	examWeight: 0.1,
	selfAssessed
});
const state = (status: StoredState['status'], extra: Partial<StoredState> = {}): StoredState => ({
	status,
	fragile: false,
	dueAt: null,
	counters: { attempts: 3 },
	...extra
});
const now = new Date('2026-03-10T08:00:00Z');

describe('assembling the skills of a learner', () => {
	const skills = [skill('a'), skill('b'), skill('c', true)];
	const edges = [
		{ from: 'a', to: 'b' },
		{ from: 'b', to: 'c' }
	];

	it('layers the graph and takes the status from the derived state only', () => {
		const views = assembleSkills({
			skills,
			states: new Map([['a', state('mastered', { dueAt: new Date('2026-03-16T10:00:00Z') })]]),
			edges,
			sources: new Map([['a', new Set(['cas', 'key'] as const)]]),
			now,
			timeZone: 'UTC'
		});
		expect(views.map((view) => [view.id, view.stage, view.status])).toEqual([
			['a', 1, 'mastered'],
			['b', 2, 'unseen'],
			['c', 3, 'unseen']
		]);
		expect(views[0]!.returnsInDays).toBe(6);
		expect(views[0]!.sources).toEqual(['cas', 'key']);
		expect(views[2]!.selfAssessed).toBe(true);
		expect(groupStages(views).map((group) => group.skills.length)).toEqual([1, 1, 1]);
		expect(statusCounts(views)).toMatchObject({ mastered: 1, unseen: 2 });
	});

	it('names the prerequisites that stand in the way of an unseen skill', () => {
		const views = assembleSkills({
			skills,
			states: new Map([['a', state('learning')]]),
			edges,
			sources: new Map(),
			now,
			timeZone: 'UTC'
		});
		expect(views[1]!.needs).toEqual([{ id: 'a', name: 'Skill a' }]);
		expect(views[2]!.needs).toEqual([{ id: 'b', name: 'Skill b' }]);
	});

	it('lets a provisional skill open the next one, and marks the inferred ones', () => {
		const views = assembleSkills({
			skills,
			states: new Map([['a', state('provisional', { counters: { attempts: 0 } })]]),
			edges,
			sources: new Map(),
			now,
			timeZone: 'UTC'
		});
		expect(views[0]!.inferred).toBe(true);
		expect(views[1]!.needs).toEqual([]);
	});

	it('returns a lapsed or overdue skill today, never a negative number of days', () => {
		const views = assembleSkills({
			skills,
			states: new Map([['a', state('consolidating', { dueAt: new Date('2026-03-01T00:00:00Z') })]]),
			edges,
			sources: new Map(),
			now,
			timeZone: 'UTC'
		});
		expect(views[0]!.returnsInDays).toBe(0);
	});
});
