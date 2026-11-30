import { describe, expect, it } from 'vitest';
import { animates, motionLevel, shows, type GameMode } from './level';

describe('motionLevel', () => {
	it.each<[GameMode, boolean, string]>([
		['full', false, 'full'],
		['full', true, 'state'],
		['calm', false, 'state'],
		['calm', true, 'state'],
		['off', false, 'none'],
		['off', true, 'none']
	])('with %s and reduced motion %s the level is %s', (mode, reduced, level) => {
		expect(motionLevel(mode, reduced)).toBe(level);
	});

	it('moves only at the full level and shows the game layer at every level but none', () => {
		expect(animates('full')).toBe(true);
		expect(animates('state')).toBe(false);
		expect(animates('none')).toBe(false);
		expect(shows('full')).toBe(true);
		expect(shows('state')).toBe(true);
		expect(shows('none')).toBe(false);
	});
});
