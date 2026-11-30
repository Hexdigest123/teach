import { describe, expect, it } from 'vitest';
import { formatDay, formatMoment } from './format.ts';

describe('formatMoment', () => {
	const moment = '2026-11-30T23:05:00Z';

	it('writes the moment in the time zone of the reader', () => {
		expect(formatMoment(moment, 'de', 'UTC')).toBe('30.11.2026, 23:05');
		// Past midnight in Berlin it is already the next day.
		expect(formatMoment(moment, 'de', 'Europe/Berlin')).toBe('01.12.2026, 00:05');
		expect(formatMoment(moment, 'en', 'America/New_York')).toBe('30 Nov 2026, 18:05');
	});

	it('follows the language', () => {
		expect(formatMoment(moment, 'de', 'UTC')).toBe('30.11.2026, 23:05');
		expect(formatMoment(moment, 'en', 'UTC')).toBe('30 Nov 2026, 23:05');
	});

	it('can show the seconds', () => {
		expect(formatMoment('2026-11-30T23:05:09Z', 'de', 'UTC', 'second')).toBe(
			'30.11.2026, 23:05:09'
		);
		expect(formatMoment('2026-11-30T23:05:09Z', 'en', 'Europe/Berlin', 'second')).toBe(
			'1 Dec 2026, 00:05:09'
		);
	});

	it('takes a Date as well', () => {
		expect(formatMoment(new Date(moment), 'en', 'UTC')).toBe('30 Nov 2026, 23:05');
	});

	it('gives nothing for a value that is no date', () => {
		expect(formatMoment('not a date', 'de', 'UTC')).toBe('');
	});
});

describe('formatDay', () => {
	const moment = '2026-11-30T23:05:00Z';

	it('writes the day without the time, in the time zone and language of the reader', () => {
		expect(formatDay(moment, 'de', 'UTC')).toBe('30.11.2026');
		expect(formatDay(moment, 'en', 'UTC')).toBe('30 Nov 2026');
		// Past midnight in Berlin it is already the next day.
		expect(formatDay(moment, 'de', 'Europe/Berlin')).toBe('01.12.2026');
		expect(formatDay(new Date(moment), 'en', 'America/New_York')).toBe('30 Nov 2026');
	});

	it('says nothing for a text that is not a date', () => {
		expect(formatDay('yesterday', 'de', 'UTC')).toBe('');
	});
});
