import { describe, expect, it } from 'vitest';
import { deviceName } from './device-name.ts';

describe('deviceName', () => {
	it.each([
		[
			'Firefox on Linux',
			'Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0',
			'Firefox (Linux)'
		],
		[
			'Chrome on Windows',
			'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
			'Chrome (Windows)'
		],
		[
			'Edge on Windows',
			'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36 Edg/128.0.0.0',
			'Edge (Windows)'
		],
		[
			'Safari on a Mac',
			'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
			'Safari (macOS)'
		],
		[
			'Safari on an iPhone',
			'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
			'Safari (iOS)'
		],
		[
			'Chrome on an iPhone',
			'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/128.0.0.0 Mobile/15E148 Safari/604.1',
			'Chrome (iOS)'
		],
		[
			'Chrome on Android, which also says Linux',
			'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36',
			'Chrome (Android)'
		],
		[
			'Firefox on Android',
			'Mozilla/5.0 (Android 14; Mobile; rv:130.0) Gecko/130.0 Firefox/130.0',
			'Firefox (Android)'
		],
		[
			'Chrome on a Chromebook',
			'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
			'Chrome (ChromeOS)'
		],
		['only the system', 'SomeBrowser (Windows NT 10.0)', 'Windows'],
		['only the browser', 'Firefox/130.0', 'Firefox']
	])('names %s', (_, userAgent, name) => {
		expect(deviceName(userAgent)).toBe(name);
	});

	it('gives nothing for a user agent that says neither', () => {
		expect(deviceName('')).toBeUndefined();
		expect(deviceName('curl/8.9.1')).toBeUndefined();
	});
});
