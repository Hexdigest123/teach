import { describe, expect, it } from 'vitest';
import { describeDetail, humaniseKey, type DetailWords } from './audit-detail.ts';

const words: DetailWords = {
	label: (key) => ({ role: 'Role', expires_at: 'Valid until', user_id: 'Account' })[key],
	word: (key, value) => (key === 'role' ? { admin: 'Admin', member: 'Member' }[value] : undefined),
	yes: 'Yes',
	no: 'No',
	hidden: 'Hidden',
	locale: 'en',
	timeZone: 'Europe/Berlin'
};

describe('the detail of an audit entry as a person reads it', () => {
	it('names a key in words and keeps the order', () => {
		const rows = describeDetail(
			[
				{ key: 'user_id', value: '6a0c1d3e-0000-4000-8000-000000000001' },
				{ key: 'role', value: 'admin' }
			],
			words
		);
		expect(rows).toEqual([
			{ label: 'Account', value: '6a0c1d3e-0000-4000-8000-000000000001' },
			{ label: 'Role', value: 'Admin' }
		]);
	});

	it('writes a time in the time zone of the reader, not as stored', () => {
		const [row] = describeDetail([{ key: 'expires_at', value: '2026-03-01T23:30:00.000Z' }], words);
		expect(row?.label).toBe('Valid until');
		expect(row?.value).toContain('2 Mar 2026');
		expect(row?.value).toContain('00:30');
		expect(row?.value).not.toContain('T23');
	});

	it('writes yes and no for a flag, and does not show what was hidden', () => {
		expect(
			describeDetail(
				[
					{ key: 'named', value: 'true' },
					{ key: 'verified', value: 'false' },
					{ key: 'token', value: '[hidden]' }
				],
				words
			)
		).toEqual([
			{ label: 'Named', value: 'Yes' },
			{ label: 'Verified', value: 'No' },
			{ label: 'Token', value: 'Hidden' }
		]);
	});

	it('reads a list and a nested value as text and not as JSON', () => {
		const rows = describeDetail(
			[
				{ key: 'fields', value: '["name","locale"]' },
				{ key: 'limit', value: '{"max":5,"window_seconds":60}' },
				{ key: 'cut', value: '{"a":"cut short…' }
			],
			words
		);
		expect(rows[0]?.value).toBe('name, locale');
		expect(rows[1]?.value).toBe('Max: 5, Window seconds: 60');
		expect(rows[2]?.value).toBe('{"a":"cut short…');
	});

	it('makes a label of a key nobody has named', () => {
		expect(humaniseKey('window_seconds')).toBe('Window seconds');
		expect(humaniseKey('a.b-c')).toBe('A b c');
		expect(humaniseKey('')).toBe('');
	});
});
