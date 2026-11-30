import { expect, test, type Page } from '@playwright/test';
import { renderMessage } from '@teach/mail';
import type { MailLocale, MessageKind } from '@teach/mail';
import { sampleData } from '@teach/mail/testing';

// Every message, in both languages, in Chromium under the conditions in which
// mail has been seen to turn unreadable: a client in the dark scheme, a viewer
// that injects the HTML into a page with a colour and a background of its own,
// and a client that drops the style block. For every piece of text it takes the
// colour the browser resolves and the background the browser paints behind it,
// and asks for the contrast that WCAG 2.2 asks for. No server is needed; the
// pages are built with setContent.

const kinds = Object.keys(sampleData) as MessageKind[];
const locales: MailLocale[] = ['de', 'en'];

function render(kind: MessageKind, locale: MailLocale) {
	return renderMessage(kind, locale, sampleData[kind] as never);
}

interface Host {
	name: string;
	/** Both the colour and the background of the element that the HTML is put into. */
	colour: string;
}

interface Condition {
	name: string;
	scheme: 'light' | 'dark';
	width: number;
	host: Host | null;
	stripStyles: boolean;
}

const hosts: (Host | null)[] = [
	null,
	{ name: 'a host that is white on white', colour: '#ffffff' },
	{ name: 'a host that is black on black', colour: '#000000' }
];

const conditions: Condition[] = [];
for (const scheme of ['light', 'dark'] as const) {
	for (const host of hosts) {
		for (const stripStyles of [false, true]) {
			conditions.push({
				name: `${scheme} scheme, ${host?.name ?? 'the message as a page'}, ${stripStyles ? 'style blocks removed' : 'style blocks kept'}`,
				scheme,
				width: 360,
				host,
				stripStyles
			});
		}
	}
	conditions.push({
		name: `${scheme} scheme, the message as a page, on a wide screen`,
		scheme,
		width: 640,
		host: null,
		stripStyles: false
	});
}

interface Options {
	host: boolean;
	/** The colour of the page of the browser where nothing paints one. */
	canvas: [number, number, number];
	minimum: number;
	minimumCode: number;
}

interface Measured {
	problems: string[];
	texts: number;
	buttons: number;
}

/** Runs in the page. Everything it uses is defined inside it. */
function measure(options: Options): Measured {
	type Rgba = [number, number, number, number];
	const problems = new Set<string>();

	const parse = (value: string): Rgba => {
		const match = /^rgba?\(([^)]+)\)$/.exec(value.trim());
		if (!match)
			throw new Error(`The browser reports a colour in a form that is not read: ${value}`);
		const [r = 0, g = 0, b = 0, a = 1] = (match[1] ?? '')
			.split(/[,\s/]+/)
			.filter(Boolean)
			.map(Number);
		return [r, g, b, a];
	};
	const over = (top: Rgba, bottom: Rgba): Rgba => {
		const alpha = top[3] + bottom[3] * (1 - top[3]);
		const mix = (i: 0 | 1 | 2) =>
			(top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3])) / (alpha === 0 ? 1 : alpha);
		return [mix(0), mix(1), mix(2), alpha];
	};
	const luminance = (colour: Rgba) => {
		const channel = (value: number) => {
			const v = value / 255;
			return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
		};
		return 0.2126 * channel(colour[0]) + 0.7152 * channel(colour[1]) + 0.0722 * channel(colour[2]);
	};
	const ratio = (a: Rgba, b: Rgba) => {
		const [darker, lighter] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [
			number,
			number
		];
		return (lighter + 0.05) / (darker + 0.05);
	};
	const show = (colour: Rgba) => `rgb(${colour.slice(0, 3).map(Math.round).join(', ')})`;
	const label = (element: Element) => {
		const classes = element.className ? `.${String(element.className).split(' ')[0]}` : '';
		return `${element.tagName.toLowerCase()}${classes} "${(element.textContent ?? '').trim().slice(0, 24)}"`;
	};

	const host = document.getElementById('host');
	const root: Element = host ?? document.body;
	const hostColour = host ? getComputedStyle(host).color : null;

	/** What is painted behind an element: the first opaque background up the tree, with the layers above it. */
	const backgroundOf = (element: Element) => {
		const layers: Rgba[] = [];
		let source: Element | null = null;
		for (let current: Element | null = element; current; current = current.parentElement) {
			const style = getComputedStyle(current);
			if (style.backgroundImage !== 'none') problems.add(`${label(current)} paints an image`);
			const colour = parse(style.backgroundColor);
			if (colour[3] === 0) continue;
			layers.push(colour);
			if (colour[3] === 1) {
				source = current;
				break;
			}
		}
		let colour: Rgba = source ? (layers.pop() as Rgba) : [...options.canvas, 1];
		while (layers.length > 0) colour = over(layers.pop() as Rgba, colour);
		return { colour, source };
	};

	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	let texts = 0;
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const element = node.parentElement;
		if (!element || ['STYLE', 'TITLE', 'SCRIPT'].includes(element.tagName)) continue;
		if ((node.textContent ?? '').replace(/\s/g, '') === '') continue;
		texts++;
		const name = label(element);
		if (element.getClientRects().length === 0) problems.add(`${name} is not displayed`);

		const style = getComputedStyle(element);
		if (style.visibility !== 'visible') problems.add(`${name} is not visible`);
		let opacity = 1;
		for (let up: Element | null = element; up; up = up.parentElement) {
			opacity *= Number(getComputedStyle(up).opacity);
		}
		if (opacity !== 1) problems.add(`${name} is drawn with an opacity of ${opacity}`);

		const { colour: background, source } = backgroundOf(element);
		const foreground = parse(style.color);
		const text = foreground[3] < 1 ? over(foreground, background) : foreground;
		const minimum = element.classList.contains('m-code') ? options.minimumCode : options.minimum;
		const measured = ratio(text, background);
		if (measured < minimum) {
			problems.add(
				`${name} has a contrast of ${measured.toFixed(2)} (needs ${minimum}): ${show(text)} on ${show(background)}`
			);
		}

		// The pair has to be the message's own: a background from a cell or a table of
		// the message, and a colour that was set on the element and not inherited.
		if (!source || !['TD', 'TABLE'].includes(source.tagName) || !root.contains(source)) {
			problems.add(`${name} is on a background that is not the message's own`);
		}
		if (!element.style.color) problems.add(`${name} has no colour of its own`);
		if (hostColour !== null && style.color === hostColour) {
			problems.add(`${name} takes the colour of the host`);
		}
	}

	// A button is a link that is a box (inline-block) in a cell. The cell has to have a
	// background of its own, the label has to read on it, and its edge has to show against
	// what is behind it. The code box has to have a background of its own as well.
	let buttons = 0;
	for (const link of root.querySelectorAll('a')) {
		if (getComputedStyle(link).display !== 'inline-block') continue;
		buttons++;
		const cell = link.closest('td');
		const own = cell ? parse(getComputedStyle(cell).backgroundColor) : null;
		if (!cell || !own || own[3] !== 1) {
			problems.add(`the button ${label(link)} has no background of its own`);
			continue;
		}
		const contrast = ratio(parse(getComputedStyle(link).color), own);
		if (contrast < options.minimum) {
			problems.add(`the button ${label(link)} has a contrast of ${contrast.toFixed(2)}`);
		}
	}
	for (const part of root.querySelectorAll('td.m-fill, td.m-code')) {
		if (parse(getComputedStyle(part).backgroundColor)[3] !== 1) {
			problems.add(`${label(part)} has no background of its own`);
		}
		const edge = parse(getComputedStyle(part).borderTopColor);
		const behind = backgroundOf(part.parentElement ?? part).colour;
		const contrast = ratio(edge, behind);
		if (contrast < 3)
			problems.add(`the edge of ${label(part)} has a contrast of ${contrast.toFixed(2)}`);
	}

	if (document.documentElement.scrollWidth > window.innerWidth) {
		problems.add(
			`the message is wider than the screen (${document.documentElement.scrollWidth} px)`
		);
	}

	return { problems: [...problems], texts, buttons };
}

async function load(page: Page, html: string, condition: Condition): Promise<void> {
	const markup = condition.stripStyles ? html.replace(/<style>[\s\S]*?<\/style>/g, '') : html;
	if (condition.host === null) {
		await page.setContent(markup);
		return;
	}
	const { colour } = condition.host;
	await page.setContent(
		`<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0"><div id="host" style="color:${colour};background-color:${colour}"></div></body></html>`
	);
	// What a webmail does: the document's own html, head and body elements are gone, and
	// what was in them is put into one element of the page.
	await page.evaluate((markup) => {
		const parsed = new DOMParser().parseFromString(markup, 'text/html');
		const host = document.getElementById('host');
		for (const style of parsed.head.querySelectorAll('style')) host?.append(style);
		host?.append(...parsed.body.childNodes);
	}, markup);
}

// Chromium paints its page in these colours where a document sets none.
const canvases: Record<Condition['scheme'], [number, number, number]> = {
	light: [255, 255, 255],
	dark: [18, 18, 18]
};

async function problemsIn(page: Page, html: string, condition: Condition): Promise<Measured> {
	await page.emulateMedia({ colorScheme: condition.scheme });
	await page.setViewportSize({ width: condition.width, height: 900 });
	await load(page, html, condition);
	return page.evaluate(measure, {
		host: condition.host !== null,
		canvas: canvases[condition.scheme],
		minimum: 4.5,
		minimumCode: 7
	});
}

/** Everything that is wrong with one message, with the checks that the measurement did anything. */
function audit(measured: Measured, text: string): string[] {
	const links = text.match(/https?:\/\/\S+/g)?.length ?? 0;
	const failures = [...measured.problems];
	// A measurement that found nothing to measure would pass for the wrong reason.
	if (measured.texts < 5) failures.push(`only ${measured.texts} texts found`);
	if (measured.buttons !== links) failures.push(`${measured.buttons} buttons for ${links} links`);
	return failures;
}

for (const condition of conditions) {
	test(`every message is readable: ${condition.name}`, async ({ page }) => {
		const failures: string[] = [];
		for (const locale of locales) {
			for (const kind of kinds) {
				const message = render(kind, locale);
				const measured = await problemsIn(page, message.html, condition);
				failures.push(...audit(measured, message.text).map((line) => `${locale} ${kind}: ${line}`));
			}
		}
		expect(failures).toEqual([]);
	});
}

// The measurement has to be able to fail. Each of these takes a message that
// passes and removes one thing that makes it pass.
test.describe('the measurement notices what is missing', () => {
	const hostile: Condition = {
		name: 'white on white, style blocks removed',
		scheme: 'light',
		width: 360,
		host: { name: 'a host that is white on white', colour: '#ffffff' },
		stripStyles: true
	};
	const blackHost: Condition = {
		...hostile,
		host: { name: 'a host that is black on black', colour: '#000000' }
	};

	const cases: [string, MessageKind, (html: string) => string, Condition, RegExp][] = [
		[
			'the colour of a paragraph',
			'sign-in-code',
			(html) => html.replace(/(<p class="m-text"[^>]*?);color:#[0-9a-f]{6};/, '$1;'),
			hostile,
			/has no colour of its own/
		],
		[
			'the colour of the button label',
			'invitation',
			(html) => html.replace(/(<a class="m-label"[^>]*?);color:#[0-9a-f]{6};/, '$1;'),
			hostile,
			/has no colour of its own|takes the colour of the host|contrast/
		],
		[
			'the background of the wrapper table',
			'sign-in-code',
			(html) =>
				html.replace(
					/<table role="presentation"[^>]*class="m-page"[^>]*>/,
					'<table role="presentation" width="100%">'
				),
			blackHost,
			/contrast|not the message's own/
		],
		[
			'the background of the code box',
			'sign-in-code',
			(html) =>
				html
					.replace(/(<td class="m-code") bgcolor="#[0-9a-f]{6}"/, '$1')
					.replace(/background-color:#efece6;/, ''),
			blackHost,
			/has no background of its own/
		],
		[
			'the background of the button',
			'invitation',
			(html) =>
				html.replace(
					/<td class="m-fill" bgcolor="#65afff" style="([^"]*?)background-color:#65afff;([^"]*)"([^>]*)>(<a class="m-label")/,
					'<td class="m-fill" style="$1$2"$3>$4'
				),
			blackHost,
			/the button .* has no background of its own/
		],
		[
			'the colour of the code',
			'sign-in-code',
			(html) => html.replace(/(<td class="m-code"[^>]*?);color:#[0-9a-f]{6};/, '$1;'),
			hostile,
			/has no colour of its own|takes the colour of the host|contrast/
		]
	];

	for (const [name, kind, mutate, condition, expected] of cases) {
		test(`without ${name}`, async ({ page }) => {
			const original = render(kind, 'en').html;
			const mutated = mutate(original);
			expect(mutated, 'the mutation changed the message').not.toBe(original);
			const text = render(kind, 'en').text;
			expect(audit(await problemsIn(page, original, condition), text)).toEqual([]);
			const after = audit(await problemsIn(page, mutated, condition), text);
			expect(after.length).toBeGreaterThan(0);
			expect(after.join('\n')).toMatch(expected);
		});
	}
});
