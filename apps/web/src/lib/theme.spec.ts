import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { colorScheme, parseTheme, themes } from './theme';

describe('parseTheme', () => {
	it.each(themes)('keeps %s', (theme) => {
		expect(parseTheme(theme)).toBe(theme);
	});

	it.each([undefined, null, '', 'Dark', 'blue', 'dark"><script>'])(
		'falls back to system for %j',
		(value) => {
			expect(parseTheme(value)).toBe('system');
		}
	);
});

describe('colorScheme', () => {
	it('allows both schemes only for system', () => {
		expect(themes.map(colorScheme)).toEqual(['light dark', 'light', 'dark']);
	});
});

type Scheme = 'light' | 'dark';
type Tokens = Record<string, Record<Scheme, string>>;

function readTokens(): Tokens {
	const css = readFileSync(new URL('./styles/tokens.css', import.meta.url), 'utf8');
	const tokens: Tokens = {};
	for (const match of css.matchAll(
		/--([a-z-]+):\s*light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)/g
	)) {
		const [, name, light, dark] = match;
		if (name && light && dark) tokens[name] = { light, dark };
	}
	return tokens;
}

function luminance(hex: string): number {
	const channel = (offset: number) => {
		const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
		return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** Contrast ratio as defined by WCAG 2. */
function contrast(a: string, b: string): number {
	const [darker, lighter] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
	return (lighter + 0.05) / (darker + 0.05);
}

describe('theme tokens', () => {
	const tokens = readTokens();
	const schemes: Scheme[] = ['light', 'dark'];
	const surfaces = ['surface', 'surface-raised', 'surface-sunken'];
	const text = [
		'ink',
		'ink-muted',
		'accent',
		'correct',
		'incorrect',
		'inconclusive',
		'mode-check',
		'mode-practice'
	];

	function pair(foreground: string, background: string, scheme: Scheme): number {
		const front = tokens[foreground]?.[scheme];
		const back = tokens[background]?.[scheme];
		if (!front || !back) throw new Error(`missing token ${foreground} or ${background}`);
		return contrast(front, back);
	}

	it('are all written as light-dark pairs', () => {
		expect(Object.keys(tokens).sort()).toEqual(
			[...surfaces, ...text, 'accent-ink', 'line', 'line-strong'].sort()
		);
	});

	// WCAG 2.2 level AA, 1.4.3: text needs 4.5 to 1.
	describe.each(schemes)('%s theme', (scheme) => {
		it.each(text.flatMap((name) => surfaces.map((surface) => [name, surface] as const)))(
			'%s is readable on %s',
			(name, surface) => {
				expect(pair(name, surface, scheme)).toBeGreaterThanOrEqual(4.5);
			}
		);

		it('text on the accent is readable', () => {
			expect(pair('accent-ink', 'accent', scheme)).toBeGreaterThanOrEqual(4.5);
		});

		// 1.4.11: the edge of a control needs 3 to 1.
		it.each(surfaces)('the edge of a control is visible on %s', (surface) => {
			expect(pair('line-strong', surface, scheme)).toBeGreaterThanOrEqual(3);
		});

		it('the two study modes do not share an accent', () => {
			expect(tokens['mode-check']?.[scheme]).not.toBe(tokens['mode-practice']?.[scheme]);
		});
	});
});
