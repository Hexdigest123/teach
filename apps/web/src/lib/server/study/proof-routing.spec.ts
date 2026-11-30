import type { PlanTask } from '@teach/core';
import { describe, expect, it } from 'vitest';
import { proofChecksOf, proofPath } from './plan.ts';
import { stepsOf } from './service.ts';

const check = (skillId: string): PlanTask => ({ kind: 'check', skillId }) as PlanTask;
const practice = (skillId: string): PlanTask => ({ kind: 'practice', skillId }) as PlanTask;

describe('the proofs of a composed day', () => {
	const playable = new Map([['a', 'item-a']]);
	const proofs = new Map([
		['b', 'proof-b'],
		['c', 'proof-c'],
		['a', 'proof-a']
	]);
	const checkItemFor = (skillId: string) => playable.get(skillId) ?? null;
	const proofItemFor = (skillId: string) => proofs.get(skillId) ?? null;

	it('sends the check of a skill with only a proof to the proof screen, once, in plan order', () => {
		const tasks = [check('c'), check('a'), check('b'), check('c'), practice('b')];
		expect(proofChecksOf(tasks, checkItemFor, proofItemFor)).toEqual(['proof-c', 'proof-b']);
	});

	it('keeps a skill that has a task for the player in the player', () => {
		expect(proofChecksOf([check('a')], checkItemFor, proofItemFor)).toEqual([]);
	});

	it('leaves out a skill with neither', () => {
		expect(proofChecksOf([check('z')], checkItemFor, proofItemFor)).toEqual([]);
	});

	it('names the proof screen', () => {
		expect(proofPath('c1')).toBe('/courses/c1/study/proof');
		expect(proofPath('c1', 'i1')).toBe('/courses/c1/study/proof/i1');
	});
});

describe('the feedback on the steps of a Lean verdict', () => {
	it('reads the steps and nothing but their number, sentence and status', () => {
		const detail = {
			reason: 'step_false',
			steps: [
				{ index: 1, quote: 'x = 1', status: 'verified', claim: 'secret', tactic: 'simp' },
				{ index: 2, quote: 'so x = 2', status: 'false', facts: ['h'] }
			]
		};
		expect(stepsOf(detail)).toEqual([
			{ index: 1, quote: 'x = 1', status: 'verified' },
			{ index: 2, quote: 'so x = 2', status: 'false' }
		]);
	});

	it('gives nothing for a verdict without steps or with steps of another shape', () => {
		expect(stepsOf(null)).toBeNull();
		expect(stepsOf({ reason: 'x' })).toBeNull();
		expect(stepsOf({ steps: [] })).toBeNull();
		expect(stepsOf({ steps: [{ index: '1', quote: 'a', status: 'verified' }] })).toBeNull();
		expect(stepsOf({ steps: [{ index: 1, quote: 'a', status: 'surprising' }] })).toBeNull();
	});
});
