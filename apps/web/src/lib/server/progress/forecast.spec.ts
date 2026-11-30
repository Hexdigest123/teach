import { describe, expect, it } from 'vitest';
import { buildForecast, forecastLength } from './forecast.ts';

const now = new Date('2026-03-10T08:00:00Z');
const at = (iso: string) => new Date(iso);

describe('the workload forecast', () => {
	it('counts one check per skill on the day it is due, and overdue ones today', () => {
		const forecast = buildForecast({
			dueAt: [
				at('2026-03-10T20:00:00Z'),
				at('2026-03-01T09:00:00Z'),
				at('2026-03-12T01:00:00Z'),
				at('2026-03-12T23:00:00Z'),
				null
			],
			now,
			timeZone: 'UTC',
			examDate: null
		});
		expect(forecast.days).toHaveLength(14);
		expect(forecast.days[0]).toEqual({ day: '2026-03-10', count: 2, minutes: 4 });
		expect(forecast.days[2]).toEqual({ day: '2026-03-12', count: 2, minutes: 4 });
		expect(forecast.days.reduce((sum, day) => sum + day.count, 0)).toBe(4);
		expect(forecast.overdue).toBe(1);
		expect(forecast.later).toBe(0);
	});

	it('reads the day in the time zone of the learner', () => {
		const forecast = buildForecast({
			dueAt: [at('2026-03-10T23:30:00Z')],
			now,
			timeZone: 'Europe/Berlin',
			examDate: null
		});
		expect(forecast.days[0]!.count).toBe(0);
		expect(forecast.days[1]!.count).toBe(1);
	});

	it('runs up to the exam date, at most eight weeks, and tells what comes later', () => {
		expect(forecastLength('2026-03-10', '2026-03-16')).toBe(7);
		expect(forecastLength('2026-03-10', '2026-03-10')).toBe(1);
		expect(forecastLength('2026-03-10', '2027-03-10')).toBe(56);
		const forecast = buildForecast({
			dueAt: [at('2026-03-13T10:00:00Z'), at('2026-03-20T10:00:00Z')],
			now,
			timeZone: 'UTC',
			examDate: '2026-03-16'
		});
		expect(forecast.days).toHaveLength(7);
		expect(forecast.days[3]!.count).toBe(1);
		expect(forecast.later).toBe(1);
	});
});
