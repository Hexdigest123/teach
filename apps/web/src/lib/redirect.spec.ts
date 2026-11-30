import { describe, expect, it } from 'vitest';
import { safeRedirectTarget } from './redirect.ts';

describe('safeRedirectTarget', () => {
	it.each([
		['/', '/'],
		['/courses', '/courses'],
		['/courses/3?tab=skills&x=1', '/courses/3?tab=skills&x=1'],
		['/a%2Fb', '/a%2Fb'],
		['/invite/abc_DEF-123', '/invite/abc_DEF-123'],
		// The fragment never reaches the server, and a location does not need it.
		['/page#section', '/page']
	])('keeps the place %j', (value, expected) => {
		expect(safeRedirectTarget(value)).toBe(expected);
	});

	it.each([
		['a host', '//evil.example'],
		['a host and a path', '//evil.example/path'],
		['a scheme', 'https://evil.example/'],
		['a scheme with a single slash', 'https:/evil.example'],
		['javascript', 'javascript:alert(1)'],
		['a data URL', 'data:text/html,x'],
		['a backslash host', '/\\evil.example'],
		['a backslash path', '/a\\b'],
		['a path that turns into a host', '/..//evil.example'],
		['a path that turns into a host, in another way', '/././/evil.example'],
		['a tab in the host', '/\t/evil.example'],
		['a newline', '/\n/evil.example'],
		['a carriage return', '/\r/evil.example'],
		['a space', '/ /evil.example'],
		['a null byte', '/\u0000'],
		['no slash', 'courses'],
		['an empty value', ''],
		['whitespace before the slash', ' /courses']
	])('refuses %s', (_, value) => {
		expect(safeRedirectTarget(value)).toBe('/');
	});

	it('refuses what is not a string', () => {
		expect(safeRedirectTarget(null)).toBe('/');
		expect(safeRedirectTarget(undefined)).toBe('/');
	});

	it('returns the fallback it is given', () => {
		expect(safeRedirectTarget('//evil.example', '/courses')).toBe('/courses');
	});
});
