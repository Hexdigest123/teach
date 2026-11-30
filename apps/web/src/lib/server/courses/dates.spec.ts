import { describe, expect, it } from 'vitest';
import { daysUntil, parseDateOnly } from './dates.ts';

describe('parseDateOnly', () => {
	it('accepts a day that exists and nothing else', () => {
		expect(parseDateOnly('2027-02-15')).toBe('2027-02-15');
		expect(parseDateOnly('2028-02-29')).toBe('2028-02-29');
		expect(parseDateOnly('2027-02-29')).toBeNull();
		expect(parseDateOnly('2027-13-01')).toBeNull();
		expect(parseDateOnly('15.02.2027')).toBeNull();
		expect(parseDateOnly('1999-01-01')).toBeNull();
		expect(parseDateOnly('')).toBeNull();
	});
});

describe('daysUntil', () => {
	it('counts whole days in the time zone of the person', () => {
		const now = new Date('2027-02-10T23:30:00Z');
		expect(daysUntil('2027-02-15', now, 'UTC')).toBe(5);
		// It is already the 11th in Berlin.
		expect(daysUntil('2027-02-15', now, 'Europe/Berlin')).toBe(4);
		expect(daysUntil('2027-02-10', now, 'UTC')).toBe(0);
		expect(daysUntil('2027-02-01', now, 'UTC')).toBe(-9);
		expect(daysUntil(null, now, 'UTC')).toBeNull();
	});
});
