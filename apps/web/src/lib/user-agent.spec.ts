import { describe, expect, it } from 'vitest';
import { summariseUserAgent } from './user-agent.ts';

describe('summariseUserAgent', () => {
	it.each([
		[
			'Chrome on Windows',
			'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
			'Chrome',
			'Windows'
		],
		[
			'Edge on Windows',
			'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
			'Edge',
			'Windows'
		],
		[
			'Firefox on Linux',
			'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
			'Firefox',
			'Linux'
		],
		[
			'Safari on macOS',
			'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
			'Safari',
			'macOS'
		],
		[
			'Safari on an iPhone, which also says Mac',
			'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
			'Safari',
			'iOS'
		],
		[
			'Chrome on an iPhone',
			'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
			'Chrome',
			'iOS'
		],
		[
			'Chrome on Android, which also says Linux',
			'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
			'Chrome',
			'Android'
		],
		[
			'Samsung Internet on Android',
			'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36',
			'Samsung Internet',
			'Android'
		],
		[
			'Opera on Windows',
			'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/115.0.0.0',
			'Opera',
			'Windows'
		],
		[
			'Chrome on ChromeOS',
			'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
			'Chrome',
			'ChromeOS'
		],
		[
			'the browser of the tests',
			'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.6778.33 Safari/537.36',
			'Chrome',
			'Linux'
		]
	])('names %s', (_, text, browser, system) => {
		expect(summariseUserAgent(text)).toEqual({ browser, system });
	});

	it.each([null, undefined, '', 'curl/8.5.0', 'Bun/1.4.5', 'Mozilla/5.0'])(
		'says nothing for %j',
		(text) => {
			expect(summariseUserAgent(text)).toEqual({ browser: null, system: null });
		}
	);

	it('says what it can: a system without a browser, and a browser without a system', () => {
		expect(summariseUserAgent('SomeClient/1.0 (Windows NT 10.0)')).toEqual({
			browser: null,
			system: 'Windows'
		});
		expect(summariseUserAgent('Firefox/133.0')).toEqual({ browser: 'Firefox', system: null });
	});

	it('keeps no part of the text in its answer and reads no more than it has to', () => {
		const long = `${'x'.repeat(600)} Firefox/133.0 Linux`;
		expect(summariseUserAgent(long)).toEqual({ browser: null, system: null });
		const answer = summariseUserAgent('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Firefox/133.0');
		expect(JSON.stringify(answer)).not.toContain('133');
		expect(JSON.stringify(answer)).not.toContain('Mozilla');
	});
});
