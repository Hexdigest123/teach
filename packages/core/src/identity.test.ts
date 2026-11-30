import { describe, expect, it } from 'vitest';
import {
	checkDisplayName,
	DISPLAY_NAME_MAX_LENGTH,
	isTimeZone,
	normaliseDisplayName
} from './identity';

describe('isTimeZone', () => {
	it.each(['UTC', 'Europe/Berlin', 'America/New_York', 'Asia/Kolkata'])('accepts %s', (name) => {
		expect(isTimeZone(name)).toBe(true);
	});

	it.each(['', 'Berlin', 'Europe/Atlantis', 'UTC+1 ', "'; drop table user; --"])(
		'refuses %j',
		(name) => {
			expect(isTimeZone(name)).toBe(false);
		}
	);
});

describe('normaliseDisplayName', () => {
	it('trims the space at both ends and keeps the space inside', () => {
		expect(normaliseDisplayName('  Ada   Lovelace \u00a0')).toBe('Ada   Lovelace');
	});

	it('writes the name in normal form C, so that one name is one string', () => {
		const decomposed = 'Mu\u0308ller';
		expect(normaliseDisplayName(decomposed)).toBe('M\u00fcller');
	});

	it.each(['Ada', 'Zoë', 'Åsa', '王小明', 'Ola Nordmann-Hansen', "O'Brien", 'محمد', '7'])(
		'accepts %j',
		(name) => {
			expect(normaliseDisplayName(name)).toBe(name.normalize('NFC'));
		}
	);

	it('counts characters as a person sees them, not UTF-16 units', () => {
		expect(normaliseDisplayName('𝔸'.repeat(DISPLAY_NAME_MAX_LENGTH))).toBeDefined();
		expect(normaliseDisplayName('𝔸'.repeat(DISPLAY_NAME_MAX_LENGTH + 1))).toBeUndefined();
		expect(normaliseDisplayName('a'.repeat(DISPLAY_NAME_MAX_LENGTH))).toBeDefined();
		expect(normaliseDisplayName('a'.repeat(DISPLAY_NAME_MAX_LENGTH + 1))).toBeUndefined();
	});

	it.each([
		['nothing', ''],
		['only space', ' \u00a0 '],
		['only invisible characters', '\u200b\u2060'],
		['a line break', 'Ada\nLovelace'],
		['a tab', 'Ada\tLovelace'],
		['a null character', 'Ada\u0000'],
		['an escape character', '\u001b[31mAda'],
		['a line separator', 'Ada\u2028Lovelace'],
		['a right-to-left override', 'Ada\u202eLovelace']
	])('refuses %s', (_, name) => {
		expect(normaliseDisplayName(name)).toBeUndefined();
	});
});

describe('checkDisplayName', () => {
	it('says what is wrong with a name', () => {
		expect(checkDisplayName('')).toEqual({ problem: 'missing' });
		expect(checkDisplayName(' \u200b ')).toEqual({ problem: 'missing' });
		expect(checkDisplayName('a'.repeat(DISPLAY_NAME_MAX_LENGTH + 1))).toEqual({
			problem: 'too_long'
		});
		expect(checkDisplayName('Ada\nLovelace')).toEqual({ problem: 'invalid_characters' });
	});

	it('gives the stored form of a good name', () => {
		expect(checkDisplayName(' Ada ')).toEqual({ name: 'Ada' });
	});
});
