import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { palette, roleDeclarations, roles, tokenOf } from './palette';
import type { PaletteKey, Role, Scheme } from './palette';

// The same reading of tokens.css as apps/web/src/lib/theme.spec.ts.
function readTokens(): Record<string, Record<Scheme, string>> {
	const css = readFileSync(
		new URL('../../../apps/web/src/lib/styles/tokens.css', import.meta.url),
		'utf8'
	);
	const tokens: Record<string, Record<Scheme, string>> = {};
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

function contrast(a: string, b: string): number {
	const [darker, lighter] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
	return (lighter + 0.05) / (darker + 0.05);
}

const schemes: Scheme[] = ['light', 'dark'];
const keys = Object.keys(palette.light) as PaletteKey[];

describe('palette', () => {
	const tokens = readTokens();

	it('has the same entries in both schemes', () => {
		expect(Object.keys(palette.dark)).toEqual(Object.keys(palette.light));
		expect(Object.keys(tokenOf)).toEqual(Object.keys(palette.light));
	});

	it.each(schemes.flatMap((scheme) => keys.map((key) => [scheme, key] as const)))(
		'%s %s equals its token',
		(scheme, key) => {
			const token = tokens[tokenOf[key]];
			expect(token, `token --${tokenOf[key]} exists in tokens.css`).toBeDefined();
			expect(palette[scheme][key]).toBe(token?.[scheme]);
		}
	);

	it('is written as six-digit hex only, which every client reads', () => {
		for (const scheme of schemes) {
			for (const value of Object.values(palette[scheme])) {
				expect(value).toMatch(/^#[0-9a-f]{6}$/);
			}
		}
	});

	// What is drawn on what. Text needs 4.5 to 1 (WCAG 2.2 1.4.3), the code 7 to 1.
	const pairs: [string, PaletteKey, PaletteKey, number][] = [
		['heading and text on the card', 'ink', 'card', 4.5],
		['heading and text on the page', 'ink', 'page', 4.5],
		['muted text on the card', 'muted', 'card', 4.5],
		['muted text on the page', 'muted', 'page', 4.5],
		['links on the card', 'accentText', 'card', 4.5],
		['the wordmark on the page', 'accentText', 'page', 4.5],
		['the button label on the button', 'accentInk', 'accent', 4.5],
		['the bars of the mark on its tile', 'accentInk', 'accent', 3],
		['the code on its box', 'ink', 'sunken', 7]
	];

	describe.each(schemes)('%s scheme', (scheme) => {
		it.each(pairs)('%s reads', (_name, foreground, background, minimum) => {
			expect(
				contrast(palette[scheme][foreground], palette[scheme][background])
			).toBeGreaterThanOrEqual(minimum);
		});

		it('keeps the edge of the button and of the code box visible', () => {
			expect(contrast(palette[scheme].accentDeep, palette[scheme].card)).toBeGreaterThanOrEqual(3);
			expect(contrast(palette[scheme].lineStrong, palette[scheme].card)).toBeGreaterThanOrEqual(3);
		});
	});
});

describe('roles', () => {
	it('every role paints something', () => {
		for (const role of Object.keys(roles) as Role[]) {
			expect(roleDeclarations(role, 'light').length).toBeGreaterThan(0);
		}
	});

	it.each(schemes)('every colour of a role in the %s scheme comes from the palette', (scheme) => {
		const values = new Set<string>(Object.values(palette[scheme]));
		for (const role of Object.keys(roles) as Role[]) {
			for (const declaration of roleDeclarations(role, scheme).split(';')) {
				expect(values.has(declaration.split(':')[1] ?? '')).toBe(true);
			}
		}
	});

	it('puts the border colour after the others, so that it wins over a border shorthand', () => {
		const declarations = roleDeclarations('code', 'light').split(';');
		expect(declarations.at(-1)).toMatch(/^border-color:/);
	});

	it('marks dark declarations important, light ones not', () => {
		expect(roleDeclarations('code', 'dark', true)).toMatch(/^(.* !important)(;.* !important)*$/);
		expect(roleDeclarations('code', 'light')).not.toContain('!important');
	});
});
