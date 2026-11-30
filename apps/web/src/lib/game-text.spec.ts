import { describe, expect, it } from 'vitest';
import { greeting, plainLine, streakText } from './game-text.ts';

// The greeting is a fixed string with numbers filled in. The reminder and the streak text never
// shame and never mention a streak at risk.
const FORBIDDEN =
	/risk|danger|lose|lost|break|broke|miss|don't|gefahr|verlier|riskier|verpass|gebrochen/i;

describe('the strings of the Today screen', () => {
	it('say the forecast with its numbers', () => {
		const text = greeting({ dueCount: 3, dueMinutes: 12, newSkills: 0, nextInDays: null });
		expect(text).toContain('12');
		expect(text).toContain('3');
	});

	it('say one and many differently', () => {
		const one = greeting({ dueCount: 1, dueMinutes: 1, newSkills: 0, nextInDays: null });
		const many = greeting({ dueCount: 5, dueMinutes: 9, newSkills: 0, nextInDays: null });
		expect(one).not.toBe(many);
		expect(one).not.toContain('1 minutes');
		expect(one).not.toContain('1 skills');
	});

	it('say when the next check returns when nothing is due, and that a skill can start', () => {
		const text = greeting({ dueCount: 0, dueMinutes: 0, newSkills: 2, nextInDays: 3 });
		expect(text).toContain('3');
		expect(text).toContain('2');
	});

	it('never mention a streak in the greeting, and never shame', () => {
		const greetings = [
			greeting({ dueCount: 4, dueMinutes: 9, newSkills: 1, nextInDays: null }),
			greeting({ dueCount: 0, dueMinutes: 0, newSkills: 0, nextInDays: 1 }),
			greeting({ dueCount: 0, dueMinutes: 0, newSkills: 0, nextInDays: null }),
			plainLine({ dueCount: 2, dueMinutes: 4, newSkills: 0, nextInDays: null })
		];
		for (const sample of greetings) {
			expect(sample).not.toMatch(FORBIDDEN);
			expect(sample).not.toMatch(/streak|serie/i);
		}
		for (const days of [0, 1, 7]) expect(streakText(days)).not.toMatch(FORBIDDEN);
		// A broken streak says only that a new one can start.
		expect(streakText(0)).toMatch(/new streak|neue serie/i);
	});

	it('are one plain line with the game elements off', () => {
		expect(plainLine({ dueCount: 2, dueMinutes: 12, newSkills: 0, nextInDays: null })).toContain(
			'12'
		);
	});
});
