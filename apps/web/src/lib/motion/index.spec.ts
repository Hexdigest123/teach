import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	durations,
	motionDuration,
	motionToken,
	parseDuration,
	prefersReducedMotion
} from './index';

afterEach(() => {
	vi.unstubAllGlobals();
});

/** A page for the functions that read it: the tokens it holds, whether the system asks for less. */
function stubPage(options: {
	tokens?: Record<string, string>;
	reduced?: boolean;
	scoped?: boolean;
}) {
	const root = {
		closest: () => (options.scoped ? ({} as Element) : null)
	};
	vi.stubGlobal('document', { documentElement: root });
	vi.stubGlobal('matchMedia', (query: string) => ({
		matches: query.includes('reduce') && !!options.reduced
	}));
	vi.stubGlobal('getComputedStyle', () => ({
		getPropertyValue: (name: string) => options.tokens?.[name] ?? ''
	}));
}

describe('parseDuration', () => {
	it.each([
		['100ms', 100],
		['250ms', 250],
		['0.25s', 250],
		['1.2s', 1200],
		[' 400ms ', 400],
		['0ms', 0]
	])('reads %s as %d milliseconds', (value, expected) => {
		expect(parseDuration(value)).toBe(expected);
	});

	it.each(['', 'fast', '10', '10px', 'ms'])('does not read %j', (value) => {
		expect(parseDuration(value)).toBeNaN();
	});
});

describe('prefersReducedMotion', () => {
	it('is false on the server, where there is no page', () => {
		expect(prefersReducedMotion()).toBe(false);
	});

	it('follows the preference of the system', () => {
		stubPage({ reduced: true });
		expect(prefersReducedMotion()).toBe(true);
		stubPage({ reduced: false });
		expect(prefersReducedMotion()).toBe(false);
	});

	it('is true inside an element marked data-motion="reduced", whatever the system says', () => {
		stubPage({ reduced: false, scoped: true });
		expect(prefersReducedMotion()).toBe(true);
	});
});

describe('the motion tokens', () => {
	it('are empty on the server and read as zero', () => {
		expect(motionToken('ease-spring')).toBe('');
		expect(motionDuration('panel')).toBe(0);
	});

	it('are read from the page by name', () => {
		stubPage({ tokens: { '--motion-ease-spring': ' cubic-bezier(0.34, 1.56, 0.64, 1) ' } });
		expect(motionToken('ease-spring')).toBe('cubic-bezier(0.34, 1.56, 0.64, 1)');
	});

	it('give a duration in milliseconds, and 0 when the token has collapsed', () => {
		stubPage({ tokens: { '--motion-duration-panel': '250ms', '--motion-duration-count': '0ms' } });
		expect(motionDuration('panel')).toBe(250);
		expect(motionDuration('count')).toBe(0);
		expect(motionDuration('burst')).toBe(0);
	});
});

describe('tokens.css', () => {
	const css = readFileSync(new URL('./../styles/tokens.css', import.meta.url), 'utf8');

	it.each(durations)(
		'names the duration %s once, and collapses it under reduced motion',
		(name) => {
			expect(css.match(new RegExp(`--motion-duration-${name}: [1-9]\\d*ms;`, 'g'))).toHaveLength(1);
			expect(css.match(new RegExp(`--motion-duration-${name}: 0ms;`, 'g'))).toHaveLength(2);
		}
	);

	it('keeps the durations of the interface design', () => {
		const read = (name: string) =>
			/(\d+)ms/.exec(css.match(new RegExp(`--motion-duration-${name}: .*;`))?.[0] ?? '')?.[1];
		expect([read('press'), read('panel'), read('progress'), read('count'), read('burst')]).toEqual([
			'100',
			'250',
			'400',
			'600',
			'1200'
		]);
	});
});
