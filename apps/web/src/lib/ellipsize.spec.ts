import { describe, expect, it } from 'vitest';
import { ellipsize } from './ellipsize.ts';

describe('ellipsize', () => {
	it('keeps a label that fits', () => {
		expect(ellipsize('Kurz', 10)).toBe('Kurz');
		expect(ellipsize('genau zehn', 10)).toBe('genau zehn');
	});

	it('cuts between words and ends in an ellipsis', () => {
		expect(ellipsize('bewerten und deren Relevanz erläutern', 18)).toBe('bewerten und…');
	});

	it('cuts inside a word only when the first word alone does not fit', () => {
		expect(ellipsize('Personalwirtschaftslehre angeben', 18)).toBe('Personalwirtschaf…');
	});

	it('is never longer than asked', () => {
		for (const length of [2, 5, 12, 29]) {
			const cut = ellipsize('Aufgaben des Vorstandsvorsitzenden beschreiben', length);
			expect(cut.length).toBeLessThanOrEqual(length);
		}
	});
});
