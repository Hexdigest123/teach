import { describe, expect, it } from 'vitest';
import { canonicalTimeZone, deviceTimeZone, timeZoneNames } from './time-zones.ts';

describe('canonicalTimeZone', () => {
	it.each([
		['Europe/Berlin', 'Europe/Berlin'],
		['europe/berlin', 'Europe/Berlin'],
		['UTC', 'UTC']
	])('writes %s as %s', (name, canonical) => {
		expect(canonicalTimeZone(name)).toBe(canonical);
	});

	it.each(['', 'Mars/Olympus', 'Europe', '../etc/passwd', 'UTC+2 '])('refuses %j', (name) => {
		expect(canonicalTimeZone(name)).toBeUndefined();
	});
});

describe('timeZoneNames', () => {
	it('lists the zones of the runtime and UTC, each once, and every one is a zone', () => {
		const names = timeZoneNames();
		expect(names).toContain('Europe/Berlin');
		expect(names).toContain('UTC');
		expect(new Set(names).size).toBe(names.length);
		for (const name of names) expect(canonicalTimeZone(name), name).toBeDefined();
	});
});

describe('deviceTimeZone', () => {
	it('is a zone that the list knows or UTC', () => {
		const zone = deviceTimeZone();
		expect(zone).toBeDefined();
		expect(timeZoneNames()).toContain(zone);
	});
});
