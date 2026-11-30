import { describe, expect, it } from 'vitest';
import {
	DEFAULT_REMINDER_MINUTE,
	decideReminder,
	dueMinutes,
	formatTimeOfDay,
	minuteOfDay,
	parseTimeOfDay,
	type ReminderInput
} from './index';

const base: ReminderInput = {
	enabled: true,
	reminderMinute: DEFAULT_REMINDER_MINUTE,
	timeZone: 'Europe/Berlin',
	// 18:30 in Berlin (UTC+1 in winter).
	now: new Date('2026-12-01T17:30:00Z'),
	lastSentDay: null,
	dueCount: 4
};

describe('times of day', () => {
	it('parses and formats', () => {
		expect(parseTimeOfDay('18:00')).toBe(1080);
		expect(parseTimeOfDay('00:00')).toBe(0);
		expect(parseTimeOfDay('24:00')).toBeNull();
		expect(parseTimeOfDay('7:00')).toBeNull();
		expect(parseTimeOfDay('')).toBeNull();
		expect(formatTimeOfDay(1080)).toBe('18:00');
		expect(formatTimeOfDay(65)).toBe('01:05');
	});

	it('reads the clock of a time zone, midnight as 0', () => {
		expect(minuteOfDay(new Date('2026-12-01T17:30:00Z'), 'Europe/Berlin')).toBe(18 * 60 + 30);
		expect(minuteOfDay(new Date('2026-12-01T23:00:00Z'), 'Europe/Berlin')).toBe(0);
		expect(minuteOfDay(new Date('2026-12-01T17:30:00Z'), 'Asia/Kolkata')).toBe(23 * 60);
	});
});

describe('decideReminder', () => {
	it('sends when due, at the chosen time, once', () => {
		expect(decideReminder(base)).toEqual({ send: true, day: '2026-12-01' });
	});

	it('sends in the time zone of the person, not of the server', () => {
		const tokyo = decideReminder({ ...base, timeZone: 'Asia/Tokyo' });
		expect(tokyo).toMatchObject({ send: false, reason: 'too_early', day: '2026-12-02' });
		const kolkata = decideReminder({ ...base, timeZone: 'Asia/Kolkata' });
		expect(kolkata).toMatchObject({ send: false, reason: 'too_late', day: '2026-12-01' });
		const newYork = decideReminder({ ...base, timeZone: 'America/New_York' });
		expect(newYork).toMatchObject({ send: false, reason: 'too_early' });
	});

	it('sends nothing when nothing is due', () => {
		expect(decideReminder({ ...base, dueCount: 0 })).toMatchObject({ reason: 'nothing_due' });
	});

	it('sends nothing to someone who switched it off', () => {
		expect(decideReminder({ ...base, enabled: false })).toMatchObject({ reason: 'disabled' });
	});

	it('sends at most once a local day', () => {
		expect(decideReminder({ ...base, lastSentDay: '2026-12-01' })).toMatchObject({
			reason: 'already_sent'
		});
		expect(decideReminder({ ...base, lastSentDay: '2026-11-30' })).toMatchObject({ send: true });
	});

	it('waits for the chosen time and does not send in the small hours after a long outage', () => {
		expect(decideReminder({ ...base, now: new Date('2026-12-01T16:59:00Z') })).toMatchObject({
			reason: 'too_early'
		});
		expect(decideReminder({ ...base, now: new Date('2026-12-01T22:30:00Z') })).toMatchObject({
			reason: 'too_late'
		});
	});
});

describe('dueMinutes', () => {
	it('is at least a minute and rounds up', () => {
		expect(dueMinutes(1, 0.2)).toBe(1);
		expect(dueMinutes(4)).toBe(8);
		expect(dueMinutes(3, 2.5)).toBe(8);
	});
});
