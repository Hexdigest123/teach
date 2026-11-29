import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { colorScheme, colourSteps, courseColours, parseTheme, roleColours, themes } from './theme';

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
	const neutrals = [...surfaces, 'ink', 'ink-muted', 'line', 'line-strong'];
	const colours = [...roleColours, ...courseColours.map((name) => `course-${name}`)];
	const tints = colours.map((colour) => `${colour}-tint`);
	// Text and controls sit on a neutral surface or on the tint of some colour.
	const backgrounds = [...surfaces, ...tints];

	function pair(foreground: string, background: string, scheme: Scheme): number {
		const front = tokens[foreground]?.[scheme];
		const back = tokens[background]?.[scheme];
		if (!front || !back) throw new Error(`missing token ${foreground} or ${background}`);
		return contrast(front, back);
	}

	it('are the neutrals and five steps of every colour, each as a light-dark pair', () => {
		const expected = [
			...neutrals,
			...colours.flatMap((colour) => colourSteps.map((step) => colour + step))
		];
		expect(Object.keys(tokens).sort()).toEqual(expected.sort());
	});

	describe.each(schemes)('%s theme', (scheme) => {
		// WCAG 2.2 level AA, 1.4.3: text needs 4.5 to 1.
		describe.each(['ink', 'ink-muted'])('%s', (text) => {
			it.each(backgrounds)('is readable on %s', (background) => {
				expect(pair(text, background, scheme)).toBeGreaterThanOrEqual(4.5);
			});
		});

		describe.each(colours)('%s', (colour) => {
			it('carries its ink on the fill', () => {
				expect(pair(`${colour}-ink`, colour, scheme)).toBeGreaterThanOrEqual(4.5);
			});

			it.each([...surfaces, `${colour}-tint`])('has text that is readable on %s', (background) => {
				expect(pair(`${colour}-text`, background, scheme)).toBeGreaterThanOrEqual(4.5);
			});

			// 1.4.11: what marks the boundary of a control needs 3 to 1.
			it.each([...surfaces, `${colour}-tint`])(
				'has an edge that is visible on %s',
				(background) => {
					expect(pair(`${colour}-deep`, background, scheme)).toBeGreaterThanOrEqual(3);
				}
			);
		});

		it.each(backgrounds)('the edge of a neutral control is visible on %s', (background) => {
			expect(pair('line-strong', background, scheme)).toBeGreaterThanOrEqual(3);
		});

		// The focus ring is the text step of the accent.
		it.each(backgrounds)('the focus ring is visible on %s', (background) => {
			expect(pair('accent-text', background, scheme)).toBeGreaterThanOrEqual(3);
		});

		it('no two colours with a job share a fill', () => {
			const fills = roleColours.map((colour) => tokens[colour]?.[scheme]);
			expect(new Set(fills).size).toBe(roleColours.length);
		});

		it('no two courses share a fill', () => {
			const fills = courseColours.map((colour) => tokens[`course-${colour}`]?.[scheme]);
			expect(new Set(fills).size).toBe(courseColours.length);
		});
	});

	it('names the focus ring and the stand-in for a course colour', () => {
		const css = readFileSync(new URL('./styles/tokens.css', import.meta.url), 'utf8');
		expect(css).toContain('--focus: var(--accent-text);');
		for (const colour of courseColours) {
			expect(css).toContain(`[data-course='${colour}']`);
		}
	});
});
