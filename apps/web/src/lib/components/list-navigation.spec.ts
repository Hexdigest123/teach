import { describe, expect, it } from 'vitest';
import { moveIndex, typeahead } from './list-navigation.ts';

const all = [true, true, true, true];
const holes = [true, false, true, true, false];

describe('moveIndex', () => {
	it('moves down and up by one', () => {
		expect(moveIndex('ArrowDown', 1, all)).toBe(2);
		expect(moveIndex('ArrowUp', 2, all)).toBe(1);
	});

	it('skips entries that cannot be chosen', () => {
		expect(moveIndex('ArrowDown', 0, holes)).toBe(2);
		expect(moveIndex('ArrowUp', 2, holes)).toBe(0);
		expect(moveIndex('End', 0, holes)).toBe(3);
	});

	it('stops at the ends, or wraps when asked to', () => {
		expect(moveIndex('ArrowDown', 3, all)).toBe(3);
		expect(moveIndex('ArrowUp', 0, all)).toBe(0);
		expect(moveIndex('ArrowDown', 3, all, true)).toBe(0);
		expect(moveIndex('ArrowUp', 0, all, true)).toBe(3);
	});

	it('starts at the first entry going down and the last going up when nothing is active', () => {
		expect(moveIndex('ArrowDown', -1, all)).toBe(0);
		expect(moveIndex('ArrowUp', -1, all)).toBe(3);
	});

	it('jumps to the ends with Home and End and by pages', () => {
		const many = Array.from({ length: 20 }, () => true);
		expect(moveIndex('Home', 7, many)).toBe(0);
		expect(moveIndex('End', 7, many)).toBe(19);
		expect(moveIndex('PageDown', 7, many)).toBe(12);
		expect(moveIndex('PageUp', 2, many)).toBe(0);
	});

	it('has no answer for a list without choosable entries', () => {
		expect(moveIndex('ArrowDown', -1, [false, false])).toBe(-1);
	});
});

describe('typeahead', () => {
	const labels = ['Deutsch', 'English', 'Español', 'Dansk'];

	it('finds the entry that starts with what was typed', () => {
		expect(typeahead('en', labels, all, 0)).toBe(1);
		expect(typeahead('es', labels, all, 0)).toBe(2);
	});

	it('ignores case', () => {
		expect(typeahead('DA', labels, all, 0)).toBe(3);
	});

	it('walks through the entries of one letter when it is repeated', () => {
		expect(typeahead('d', labels, all, 0)).toBe(3);
		expect(typeahead('dd', labels, all, 3)).toBe(0);
	});

	it('does not choose an entry that is disabled and finds nothing for nonsense', () => {
		expect(typeahead('en', labels, [true, false, true, true], 0)).toBe(-1);
		expect(typeahead('x', labels, all, 0)).toBe(-1);
		expect(typeahead('', labels, all, 0)).toBe(-1);
	});
});
