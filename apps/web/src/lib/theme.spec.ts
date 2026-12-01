import { readdirSync, readFileSync } from 'node:fs';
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
	const neutrals = [...surfaces, 'ink', 'ink-muted', 'line', 'line-strong', 'on-deep'];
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

			// White on the deep shade: large text everywhere (1.4.3, 3 to 1); text of any size
			// only where a pair below says so.
			it('carries white large text on the deep shade', () => {
				expect(pair('on-deep', `${colour}-deep`, scheme)).toBeGreaterThanOrEqual(3);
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

	// Every pair of text or edge and background that a component draws, by component. A
	// component that starts to use a pair that is not here has to add it, with the
	// minimum that applies: 4.5 for text (1.4.3), 3 for what marks a control or carries
	// meaning in a drawing (1.4.11).
	type Pair = [component: string, foreground: string, background: string, minimum: 3 | 4.5];
	const componentPairs: Pair[] = [
		// Controls: Input, Textarea, Select
		['control', 'ink', 'surface-raised', 4.5],
		['control placeholder and read-only', 'ink-muted', 'surface-raised', 4.5],
		['control disabled', 'ink-muted', 'surface-sunken', 4.5],
		['control read-only', 'ink-muted', 'surface-sunken', 4.5],
		['control read-only edge', 'line-strong', 'surface-sunken', 3],
		['control edge', 'line-strong', 'surface', 3],
		['control edge', 'line-strong', 'surface-raised', 3],
		['control edge when invalid', 'danger-deep', 'surface', 3],
		['control edge when invalid', 'danger-deep', 'surface-raised', 3],
		// Field
		['field label', 'ink', 'surface', 4.5],
		['field label', 'ink', 'surface-raised', 4.5],
		['field hint', 'ink-muted', 'surface', 4.5],
		['field hint', 'ink-muted', 'surface-raised', 4.5],
		['field error', 'danger-text', 'surface', 4.5],
		['field error', 'danger-text', 'surface-raised', 4.5],
		// Checkbox and RadioGroup (list)
		['checkbox edge', 'line-strong', 'surface-raised', 3],
		['checkbox chosen edge', 'accent-deep', 'surface-raised', 3],
		['checkbox tick', 'accent-ink', 'accent', 4.5],
		['radio dot', 'accent-ink', 'accent', 3],
		['radio disabled label', 'ink-muted', 'surface', 4.5],
		// Switch
		['switch track edge', 'line-strong', 'surface', 3],
		['switch track edge', 'line-strong', 'surface-raised', 3],
		['switch knob off, on the track', 'line-strong', 'surface-sunken', 3],
		['switch knob on, on the track', 'accent-ink', 'accent', 3],
		['switch tick', 'accent', 'accent-ink', 4.5],
		['switch track on, edge', 'accent-deep', 'surface-raised', 3],
		// RadioGroup (segments)
		['segment label', 'ink', 'surface-raised', 4.5],
		['segment chosen label', 'accent-text', 'accent-tint', 4.5],
		['segment chosen edge', 'accent-deep', 'surface', 3],
		['segment disabled', 'ink-muted', 'surface-sunken', 4.5],
		// Alert: information and success, warning, error
		['alert text', 'ink', 'accent-tint', 4.5],
		['alert text', 'ink', 'surface-sunken', 4.5],
		['alert text', 'ink', 'danger-tint', 4.5],
		['alert edge, information', 'accent-deep', 'surface', 3],
		['alert edge, information', 'accent-deep', 'surface-raised', 3],
		['alert edge, warning', 'line-strong', 'surface', 3],
		['alert edge, warning', 'line-strong', 'surface-raised', 3],
		['alert edge, error', 'danger-deep', 'surface', 3],
		['alert edge, error', 'danger-deep', 'surface-raised', 3],
		['alert icon, information', 'accent-text', 'accent-tint', 4.5],
		['alert icon, warning', 'ink', 'surface-sunken', 4.5],
		['alert icon, error', 'danger-text', 'danger-tint', 4.5],
		// Table
		['table text', 'ink', 'surface-raised', 4.5],
		['table header', 'ink', 'surface-sunken', 4.5],
		['table header, sorted', 'accent-text', 'surface-sunken', 4.5],
		['table hint', 'ink-muted', 'surface', 4.5],
		// Link, SubNav, Pagination
		['link', 'accent-text', 'surface', 4.5],
		['link', 'accent-text', 'surface-raised', 4.5],
		['link in the header, pointed at', 'accent-text', 'accent-tint', 4.5],
		['subnav', 'ink', 'surface', 4.5],
		['subnav, pointed at', 'ink', 'surface-sunken', 4.5],
		['subnav, current', 'accent-text', 'accent-tint', 4.5],
		['subnav, current, edge', 'accent-deep', 'surface', 3],
		// EmptyState, Dialog, Disclosure
		['empty state title', 'ink', 'surface-raised', 4.5],
		['empty state text', 'ink-muted', 'surface-raised', 4.5],
		['empty state icon, in its disc', 'accent-text', 'accent-tint', 3],
		// Chip: a neutral one is ink on the sunken surface; a coloured one is its text on its tint (above)
		['chip, neutral', 'ink', 'surface-sunken', 4.5],
		// The header of the app: the place that is open
		['header place, current', 'accent-text', 'accent-tint', 4.5],
		['header place', 'ink', 'surface-raised', 4.5],
		// FileInput as a drop zone: the prompt on the tint, the disc in the accent
		['drop zone prompt', 'ink', 'accent-tint', 4.5],
		['drop zone disc', 'on-deep', 'accent-deep', 3],
		// Today: the mascot's speech bubble
		['speech bubble', 'ink', 'accent-tint', 4.5],
		// CourseHeader, the course dashboard and CourseCard draw the course's ink on its fill and its
		// text on raised surfaces, which every course colour is checked for above; the tags on a
		// cover are ink
		['tag on a course cover', 'ink', 'surface-raised', 4.5],
		['dialog text', 'ink', 'surface-raised', 4.5],
		['disclosure', 'ink', 'surface', 4.5],
		['disclosure', 'ink', 'surface-raised', 4.5],
		// Button: primary and danger are white on the deep shade
		['button label, primary', 'on-deep', 'accent-deep', 4.5],
		['button label, danger', 'on-deep', 'danger-deep', 4.5],
		['button body, primary', 'accent-deep', 'surface', 3],
		['button body, danger', 'danger-deep', 'surface', 3],
		['button label, quiet', 'accent-text', 'surface', 4.5],
		['button label, quiet, pointed at', 'accent-text', 'accent-tint', 4.5],
		['button label, disabled', 'ink-muted', 'surface-sunken', 4.5],
		['button edge, secondary', 'line-strong', 'surface', 3],
		// Logo
		['wordmark', 'accent-text', 'surface-raised', 4.5],
		['mark edge', 'accent-deep', 'surface-raised', 3],
		['mark bars', 'accent-ink', 'accent', 3],
		// PageHeader, ItemList, ErrorState: on the page and in a card
		['page title', 'ink', 'surface', 4.5],
		['page text', 'ink-muted', 'surface', 4.5],
		['item list name', 'ink', 'surface-raised', 4.5],
		['item list facts', 'ink-muted', 'surface-raised', 4.5],
		['error state text', 'ink', 'surface-raised', 4.5],
		['error state details', 'ink-muted', 'surface-raised', 4.5],
		// Dialog: the description under the title
		['dialog description', 'ink-muted', 'surface-raised', 4.5],
		// The session player in check mode: the header band is the mode colour, the screen its tint
		['check header text and way out', 'check-ink', 'check', 4.5],
		['check header bar track edge', 'check-ink', 'check', 3],
		['check header bar fill on the band', 'check-ink', 'check', 3],
		['check header band edge', 'check-deep', 'check-tint', 3],
		['check screen text', 'ink', 'check-tint', 4.5],
		['check screen caption', 'ink-muted', 'check-tint', 4.5],
		['check screen field error', 'danger-text', 'check-tint', 4.5],
		['confidence pill chosen', 'check-ink', 'check', 4.5],
		['confidence pill chosen edge', 'check-deep', 'check-tint', 3],
		['confidence pill edge', 'line-strong', 'check-tint', 3],
		// The verdict panel: the strip takes the colour of the outcome, the body is a raised surface
		['verdict strip, correct', 'correct-ink', 'correct', 4.5],
		['verdict strip, incorrect', 'incorrect-ink', 'incorrect', 4.5],
		['verdict strip, not decided', 'inconclusive-ink', 'inconclusive', 4.5],
		['verdict panel text', 'ink', 'surface-raised', 4.5],
		['verdict panel caption', 'ink-muted', 'surface-raised', 4.5],
		['verdict panel edge', 'line-strong', 'check-tint', 3],
		['wrong line text', 'incorrect-text', 'incorrect-tint', 4.5],
		['wrong line ink', 'ink', 'incorrect-tint', 4.5],
		['wrong line edge', 'incorrect-deep', 'surface-raised', 3],
		['explanation by AI, frame', 'line-strong', 'surface-raised', 3],
		// The game layer and the progress drawings: a mark that stands on its own (a tick, an
		// outline glyph, a bar or an arc that fills, a reached tier) takes the text step, at the
		// minimum for text, so that it reads as clearly as the words beside it. The deep step is
		// only the edge around a bright fill.
		['quest done, edge', 'xp-text', 'surface', 4.5],
		['quest done, edge', 'xp-text', 'surface-raised', 4.5],
		['quest done, tick and bar', 'xp-text', 'xp-tint', 4.5],
		['quest bar track edge', 'line-strong', 'xp-tint', 3],
		['quest bar track edge', 'line-strong', 'surface-raised', 3],
		['goal ring tick and rest day', 'xp-text', 'surface-raised', 4.5],
		['badge tier reached', 'mastered-text', 'surface-raised', 4.5],
		['streak freeze flame', 'accent-text', 'accent-tint', 4.5],
		['learning arc', 'accent-text', 'surface-raised', 4.5],
		['confusable edge in the skill map', 'accent-text', 'surface-raised', 4.5]
	];

	describe.each(schemes)('%s theme: the pairs that the components draw', (scheme) => {
		it.each(componentPairs)('%s: %s on %s', (_component, foreground, background, minimum) => {
			expect(pair(foreground, background, scheme)).toBeGreaterThanOrEqual(minimum);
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

describe('the styles of the components', () => {
	const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
	const componentsDir = new URL('./components/', import.meta.url);
	const files = readdirSync(componentsDir).filter((name) => name.endsWith('.svelte'));
	const sources: [file: string, text: string][] = [
		...files.map((name): [string, string] => [`components/${name}`, read(`./components/${name}`)]),
		['styles/controls.css', read('./styles/controls.css')]
	];

	// Names that are declared: in the tokens, in the theme of Tailwind, and by a component itself.
	const declared = new Set<string>();
	for (const css of [
		read('./styles/tokens.css'),
		read('../routes/layout.css'),
		...sources.map(([, text]) => text)
	]) {
		for (const match of css.matchAll(/(?:^|[\s{;"'])(?:style:)?(--[a-z0-9-]+)\s*[:=]/g)) {
			declared.add(match[1] ?? '');
		}
	}

	it.each(sources)('%s names only tokens that exist', (_file, text) => {
		const missing = [...text.matchAll(/var\((--[a-z0-9-]+)/g)]
			.map((match) => match[1] ?? '')
			.filter((name) => !declared.has(name));
		expect(missing).toEqual([]);
	});
});
