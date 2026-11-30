import { describe, expect, it } from 'vitest';
import { generateStructuredTasks, type ReferenceProof } from './structured';

const proof: ReferenceProof = {
	statement: 'The sum of two even numbers is even.',
	steps: [
		{
			text: 'Let $a = 2k$ and $b = 2m$.',
			gaps: ['b = 2m', '2k'],
			flawed: 'Let $a = 2k$ and $b = 2k + 1$.'
		},
		{ text: 'Then $a + b = 2k + 2m$.' },
		{ text: 'So $a + b = 2(k + m)$, which is even.', gaps: ['2(k + m)'] }
	]
};

describe('structured proof tasks', () => {
	it('makes an ordering, a gaps and a find-the-error task from a reference proof', () => {
		const tasks = generateStructuredTasks(proof);
		expect(tasks.map((task) => task.kind)).toEqual(['ordering', 'gaps', 'find_error']);
	});

	it('shuffles the pieces but keeps the key in proof order', () => {
		const ordering = generateStructuredTasks(proof)[0]!;
		const pieces = (ordering.choices.pieces as { id: string; text_md: string }[]).map((p) => p.id);
		expect(ordering.checkerSpec.expected).toEqual(['p1', 'p2', 'p3']);
		expect(pieces).not.toEqual(['p1', 'p2', 'p3']);
		expect([...pieces].sort()).toEqual(['p1', 'p2', 'p3']);
	});

	it('blanks the named passages and keeps them as the key', () => {
		const gaps = generateStructuredTasks(proof)[1]!;
		expect(gaps.promptMd).toContain('[[g1]]');
		expect(gaps.promptMd).not.toContain('b = 2m');
		// '2k' stands in two steps and would give itself away: it is not blanked.
		expect(gaps.checkerSpec.expected).toEqual(['b = 2m', '2(k + m)']);
	});

	it('puts the flawed step in the proof and the right step number in the key', () => {
		const findError = generateStructuredTasks(proof)[2]!;
		expect(findError.promptMd).toContain('b = 2k + 1');
		expect(findError.checkerSpec.expected).toBe('s1');
		expect(findError.choices.options).toHaveLength(3);
	});

	it('is the same on every run and skips what the proof cannot support', () => {
		expect(generateStructuredTasks(proof)).toEqual(generateStructuredTasks(proof));
		expect(
			generateStructuredTasks({ statement: 'S', steps: [{ text: 'one' }, { text: 'two' }] })
		).toEqual([]);
	});
});
