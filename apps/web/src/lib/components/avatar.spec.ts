import { describe, expect, it } from 'vitest';
import { initials } from './avatar.ts';

describe('initials', () => {
	it('takes the first letter of the first and of the last word', () => {
		expect(initials('Ada Lovelace')).toBe('AL');
		expect(initials('Ada Augusta King Lovelace')).toBe('AL');
	});

	it('takes one letter for one word, and upper-cases it', () => {
		expect(initials('ada')).toBe('A');
	});

	it('ignores extra white space', () => {
		expect(initials('  ada   lovelace ')).toBe('AL');
	});

	it('keeps letters with accents and from other alphabets', () => {
		expect(initials('Ωmega Ärger')).toBe('ΩÄ');
	});

	it('falls back to the start of the address without a name, and to nothing without both', () => {
		expect(initials('', 'grace@example.org')).toBe('G');
		expect(initials('  ', '')).toBe('');
	});
});
