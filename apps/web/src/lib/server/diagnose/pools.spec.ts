import type { ItemUse } from '@teach/db';
import { describe, expect, it } from 'vitest';
import { buildPools, confirmationItem } from './pools.ts';

const use = (itemId: string, extra: Partial<ItemUse> = {}): ItemUse => ({
	itemId,
	skillId: 's1',
	purpose: 'check',
	source: 'manual',
	answerType: 'math',
	expectedSeconds: 30,
	hasSolution: true,
	templateId: `t-${itemId}`,
	workedSteps: 0,
	...extra
});

describe('where the items of a course may be used', () => {
	it('never uses an exam task as a probe', () => {
		const pools = buildPools(
			[use('a', { source: 'exam' }), use('b', { source: 'sheet' })],
			new Set()
		);
		expect(pools.probes.get('s1')).toEqual(['b']);
		expect(buildPools([use('a', { source: 'exam' })], new Set()).probes.has('s1')).toBe(false);
	});

	it('leaves proofs out: they are answered on a screen of their own', () => {
		const pools = buildPools([use('a', { answerType: 'proof' }), use('b')], new Set());
		expect(pools.probes.get('s1')).toEqual(['b']);
		expect(pools.introductions.get('s1')?.task).toEqual(['b']);
	});

	it('prefers probe templates, and tasks the learner has not seen', () => {
		const uses = [use('c1'), use('p1', { purpose: 'probe' }), use('p2', { purpose: 'probe' })];
		expect(buildPools(uses, new Set()).probes.get('s1')).toEqual(['p1', 'p2']);
		expect(buildPools(uses, new Set(['p1'])).probes.get('s1')).toEqual(['p2', 'p1']);
	});

	it('takes worked examples only from worked-example templates, and only with a solution', () => {
		const uses = [
			use('w1', { purpose: 'worked_example' }),
			use('w2', { purpose: 'worked_example', hasSolution: false }),
			use('c1')
		];
		const intro = buildPools(uses, new Set()).introductions.get('s1')!;
		expect(intro.example).toEqual(['w1']);
		expect(intro.task).toEqual(['c1']);
	});

	it('cuts faded and completion steps only from worked examples with steps, unseen first', () => {
		const uses = [
			use('t1', { purpose: 'practice' }),
			use('g1', { purpose: 'practice', answerType: 'gaps' }),
			use('w1', { purpose: 'worked_example', workedSteps: 3 }),
			use('w2', { purpose: 'worked_example', workedSteps: 1 }),
			use('w3', { purpose: 'worked_example', workedSteps: 2, templateId: 'T' })
		];
		const intro = buildPools(uses, new Set(['w1'])).introductions.get('s1')!;
		expect(intro.stepped).toEqual(['w3', 'w1']);
		expect(intro.example).toEqual(['w2', 'w3', 'w1']);
		expect(intro.stepCount?.get('w1')).toBe(3);
		expect(intro.templateOf?.get('w3')).toBe('T');
		expect(intro.task).toEqual(['t1', 'g1']);
	});
});

describe('the task of a confirmation check', () => {
	it('is never a probe the learner answered, an old exam task or a proof', () => {
		const uses = [
			use('probe'),
			use('exam', { source: 'exam' }),
			use('proof', { answerType: 'proof' }),
			use('practice', { purpose: 'practice' }),
			use('fresh')
		];
		expect(confirmationItem(uses, 's1', new Set(), new Set(['probe']))).toBe('fresh');
		expect(confirmationItem(uses, 's1', new Set(['fresh']), new Set(['probe']))).toBe('fresh');
		expect(confirmationItem(uses.slice(0, 4), 's1', new Set(), new Set(['probe']))).toBeUndefined();
	});

	it('prefers a task the learner has not seen', () => {
		const uses = [use('a'), use('b'), use('c')];
		expect(confirmationItem(uses, 's1', new Set(['a']), new Set(['c']))).toBe('b');
	});
});
