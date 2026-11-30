import { describe, expect, it } from 'vitest';
import {
	MAX_SOUND_SECONDS,
	TONE_GAIN,
	soundLength,
	soundNames,
	tones,
	playSound
} from './game-sound.ts';

describe('the sounds of the game layer', () => {
	it('are three, each short, quiet and made of audible tones', () => {
		expect(soundNames).toHaveLength(3);
		for (const name of soundNames) {
			expect(tones[name].length).toBeGreaterThan(0);
			expect(soundLength(name)).toBeLessThanOrEqual(MAX_SOUND_SECONDS);
			for (const tone of tones[name]) {
				expect(tone.frequency).toBeGreaterThan(200);
				expect(tone.frequency).toBeLessThan(4000);
				expect(tone.length).toBeGreaterThan(0.05);
			}
		}
		expect(TONE_GAIN).toBeLessThanOrEqual(0.2);
	});

	it('are three different sounds', () => {
		const shapes = soundNames.map((name) => JSON.stringify(tones[name]));
		expect(new Set(shapes).size).toBe(3);
	});

	it('stay silent where there is no WebAudio, and report it', () => {
		// The server test environment has no AudioContext: nothing starts and nothing throws.
		expect(playSound('correct')).toBe(false);
	});
});
