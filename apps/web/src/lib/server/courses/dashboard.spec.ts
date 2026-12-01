import { describe, expect, it } from 'vitest';
import type { ParseStatus, PathNodeState } from '@teach/core';
import type { JobStatus } from '@teach/db';
import type { PathNodeView, PathView } from '#lib/components/path/types.ts';
import { pathNotice, pathProgress, processingNotice, strengthenSkills } from './dashboard.ts';

const docs = (...statuses: ParseStatus[]) => statuses.map((parseStatus) => ({ parseStatus }));
const jobs = (...statuses: JobStatus[]) => statuses.map((status) => ({ status }));

describe('processingNotice', () => {
	it('says nothing while the course is at rest', () => {
		expect(processingNotice([], [])).toBeNull();
		expect(processingNotice(docs('parsed', 'failed'), jobs('succeeded', 'failed'))).toBeNull();
	});

	it('says nothing for files that were only uploaded', () => {
		expect(processingNotice(docs('uploaded', 'uploaded'), [])).toBeNull();
	});

	it('counts the files read of those sent on while files are read', () => {
		expect(
			processingNotice(
				docs('parsed', 'failed', 'parsing', 'queued', 'queued', 'uploaded'),
				jobs('running')
			)
		).toEqual({ kind: 'files', done: 2, total: 5 });
	});

	it('counts the open steps once every file is read', () => {
		expect(
			processingNotice(docs('parsed', 'parsed'), jobs('succeeded', 'running', 'queued', 'queued'))
		).toEqual({ kind: 'steps', open: 3 });
	});
});

/** A path of one unit with skills `a` and `b`: intro and check of each, then the review. */
function pathOf(
	states: { a: [PathNodeState, PathNodeState]; b: [PathNodeState, PathNodeState] },
	review: PathNodeState
): PathView {
	const nodes: PathNodeView[] = [];
	for (const skill of ['a', 'b'] as const) {
		(['intro', 'check'] as const).forEach((kind, index) =>
			nodes.push({
				key: `skill:${skill}:${kind}`,
				kind,
				unitId: 'u1',
				skillId: skill,
				lesson: null,
				state: states[skill][index],
				label: skill
			})
		);
	}
	nodes.push({
		key: 'unit:u1:review',
		kind: 'review',
		unitId: 'u1',
		skillId: null,
		lesson: null,
		state: review,
		label: 'Unit'
	});
	return {
		courseId: 'c1',
		current: nodes.find((node) => node.state === 'current')?.key ?? null,
		units: [
			{
				id: 'u1',
				position: 1,
				title: 'Unit',
				summary: null,
				skillIds: ['a', 'b'],
				state: 'current',
				testOut: false,
				nodes
			}
		]
	};
}

describe('pathProgress', () => {
	it('counts the passed lessons of those that can be taken, not those in preparation', () => {
		const path = pathOf({ a: ['done', 'done'], b: ['current', 'preparing'] }, 'locked');
		expect(pathProgress(path)).toEqual({ done: 2, total: 4 });
	});
});

describe('pathNotice', () => {
	it('says nothing while a lesson can be started', () => {
		expect(pathNotice(pathOf({ a: ['done', 'current'], b: ['locked', 'locked'] }, 'locked'))).toBe(
			null
		);
	});

	it('says the lessons are being prepared when none is ready', () => {
		const all = pathOf(
			{ a: ['preparing', 'preparing'], b: ['preparing', 'preparing'] },
			'preparing'
		);
		expect(pathNotice(all)).toBe('preparing');
		const rest = pathOf({ a: ['done', 'done'], b: ['preparing', 'preparing'] }, 'preparing');
		expect(pathNotice(rest)).toBe('preparing');
	});

	it('says the course is complete when every lesson is passed', () => {
		expect(pathNotice(pathOf({ a: ['done', 'done'], b: ['done', 'done'] }, 'done'))).toBe(
			'complete'
		);
	});

	it('says nothing for a path without lessons', () => {
		expect(pathNotice({ courseId: 'c1', current: null, units: [] })).toBe(null);
	});
});

describe('strengthenSkills', () => {
	type SkillStatus = Parameters<typeof strengthenSkills>[1][number]['status'];
	const skill = (id: string, status: SkillStatus, fragile = false) => ({
		id,
		name: id.toUpperCase(),
		status,
		fragile
	});

	it('offers the skills whose check is passed, the weakest first, and no other', () => {
		const path = pathOf({ a: ['done', 'done'], b: ['done', 'done'] }, 'current');
		const offered = strengthenSkills(path, [
			skill('a', 'mastered'),
			skill('b', 'learning', true),
			// Learned before the path, but its check on the path is not passed: practice stays locked.
			skill('c', 'consolidating', true),
			skill('d', 'unseen'),
			skill('e', 'learning')
		]);
		expect(offered.map((entry) => entry.id)).toEqual(['b', 'a']);
	});

	it('keeps the order of the path between skills alike', () => {
		const path = pathOf({ a: ['done', 'done'], b: ['done', 'done'] }, 'current');
		const offered = strengthenSkills(path, [skill('b', 'mastered'), skill('a', 'mastered')]);
		expect(offered.map((entry) => entry.id)).toEqual(['a', 'b']);
	});
});
