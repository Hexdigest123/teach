import { describe, expect, it } from 'vitest';
import { isLittleEvidence, percentOf, pointsOf, readCalibration } from './format.ts';

describe('honest numbers', () => {
	it('cuts a share to whole percent and never rounds it up', () => {
		expect(percentOf(0.699)).toBe(69);
		expect(percentOf(0.29)).toBe(29);
		expect(percentOf(0.9)).toBe(90);
		expect(percentOf(1)).toBe(100);
		expect(percentOf(0.9999)).toBe(99);
		expect(percentOf(0)).toBe(0);
	});

	it('cuts a gap toward zero', () => {
		expect(pointsOf(0.159)).toBe(15);
		expect(pointsOf(-0.159)).toBe(-15);
		expect(pointsOf(0.2)).toBe(20);
		expect(pointsOf(-0.2)).toBe(-20);
	});

	it('reads the calibration within ten points as matching', () => {
		expect(readCalibration(null).reading).toBe('none');
		expect(readCalibration(0.1)).toEqual({ reading: 'matching', points: 10 });
		expect(readCalibration(-0.05).reading).toBe('matching');
		expect(readCalibration(0.2)).toEqual({ reading: 'over', points: 20 });
		expect(readCalibration(-0.31)).toEqual({ reading: 'under', points: 31 });
	});

	it('warns about little evidence below five checks, and not about none', () => {
		expect(isLittleEvidence(0)).toBe(false);
		expect(isLittleEvidence(4)).toBe(true);
		expect(isLittleEvidence(5)).toBe(false);
	});
});
