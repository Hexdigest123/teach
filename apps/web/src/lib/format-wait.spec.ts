import { describe, expect, it } from 'vitest';
import { formatWait } from './format-wait.ts';

describe('formatWait', () => {
	it('names seconds, minutes and hours in the language of the page', () => {
		expect(formatWait(40, 'en')).toBe('40 seconds');
		expect(formatWait(900, 'en')).toBe('15 minutes');
		expect(formatWait(3600, 'en')).toBe('1 hour');
		expect(formatWait(900, 'de')).toBe('15 Minuten');
		expect(formatWait(3600, 'de')).toBe('1 Stunde');
	});

	it('rounds up, and never says zero', () => {
		expect(formatWait(61, 'en')).toBe('2 minutes');
		expect(formatWait(0.2, 'en')).toBe('1 second');
		expect(formatWait(3601, 'en')).toBe('2 hours');
	});
});
