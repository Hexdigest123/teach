import { describe, expect, it } from 'vitest';
import { isTimeZone } from './identity';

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
