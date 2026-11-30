import { describe, expect, it } from 'vitest';
import { formatBytes } from './format-bytes.ts';

describe('formatBytes', () => {
	it('writes a size with the unit that fits, in the number format of the language', () => {
		expect(formatBytes(0, 'en')).toBe('0 B');
		expect(formatBytes(812, 'en')).toBe('812 B');
		expect(formatBytes(1536, 'en')).toBe('1.5 KB');
		expect(formatBytes(1536, 'de')).toBe('1,5 KB');
		expect(formatBytes(50 * 1024 * 1024, 'en')).toBe('50 MB');
		expect(formatBytes(3 * 1024 ** 3, 'en')).toBe('3 GB');
		expect(formatBytes(-5, 'en')).toBe('0 B');
	});
});
