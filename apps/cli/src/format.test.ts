import { describe, expect, it } from 'vitest';
import { formatTime, parseCount, printable, table } from './format';

describe('printable', () => {
	it('keeps ordinary text, including accents and emoji', () => {
		expect(printable('Zoë Müller 日本語 🙂')).toBe('Zoë Müller 日本語 🙂');
	});

	it('replaces line breaks, escape sequences and text direction controls', () => {
		expect(printable('a\nb\rc\u001b[31md\u0007e')).toBe('a?b?c?[31md?e');
		expect(printable('left\u202eright\u2066')).toBe('left?right?');
		expect(printable('x\u2028y\u2029z')).toBe('x?y?z');
	});
});

describe('table', () => {
	it('aligns the columns and does not pad the last one', () => {
		expect(
			table(
				['NAME', 'N'],
				[
					['Ada', '1'],
					['Barbara Liskov', '22']
				]
			)
		).toEqual(['NAME            N', 'Ada             1', 'Barbara Liskov  22']);
	});

	it('makes the cells printable before it measures them', () => {
		expect(table(['A', 'B'], [['x\ny', '1']])).toEqual(['A    B', 'x?y  1']);
	});
});

describe('formatTime and parseCount', () => {
	it('writes a moment in UTC to the second', () => {
		expect(formatTime(new Date('2026-11-30T15:51:05.678Z'))).toBe('2026-11-30T15:51:05Z');
	});

	it('takes whole numbers from 1 and nothing else', () => {
		expect(parseCount('50')).toBe(50);
		for (const text of ['0', '-1', '1.5', '1e3', ' 5', '', 'abc', '99999999999']) {
			expect(parseCount(text), text).toBeUndefined();
		}
	});
});
