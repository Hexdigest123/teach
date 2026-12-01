import { describe, expect, it } from 'vitest';
import { firstErrorStepBy, itemMisconceptionLabel } from './service.ts';

describe('the source of each part of the feedback', () => {
	it('labels a first wrong line as found by AI unless a checker found it', () => {
		for (const source of ['cas', 'key', 'tests', 'lean']) {
			expect(firstErrorStepBy(source)).toBe('checker');
		}
		expect(firstErrorStepBy('ai')).toBe('ai');
		expect(firstErrorStepBy('self')).toBe('ai');
		expect(firstErrorStepBy(undefined)).toBe('checker');
	});

	it('finds the label of a misconception a hand-written item lists', () => {
		const params = { misconceptions: [{ id: 'm1', label: 'Swaps the conditional' }, 'junk'] };
		expect(itemMisconceptionLabel(params, 'm1')).toBe('Swaps the conditional');
		expect(itemMisconceptionLabel(params, 'm2')).toBeNull();
		expect(itemMisconceptionLabel(null, 'm1')).toBeNull();
	});
});
