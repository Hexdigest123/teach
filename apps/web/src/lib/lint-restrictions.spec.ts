import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import svelte from 'eslint-plugin-svelte';
import ts from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { restrictions } from '../../eslint.restrictions.js';

// The restrictions of eslint.restrictions.js, applied to snippets that sit at
// the path of a screen, a component or the motion folder. The type-aware part
// of the real configuration is left out: it does not matter for these rules.

const root = fileURLToPath(new URL('../..', import.meta.url));

const eslint = new ESLint({
	cwd: root,
	overrideConfigFile: true,
	overrideConfig: [
		...svelte.configs.base,
		{
			files: ['**/*.svelte'],
			languageOptions: { parserOptions: { parser: ts.parser } }
		},
		{ files: ['**/*.ts'], languageOptions: { parser: ts.parser } },
		...restrictions
	]
});

/** The rules that flag the code when it is linted as the file at `file`. */
async function flagged(code: string, file: string): Promise<string[]> {
	const [result] = await eslint.lintText(code, { filePath: path.join(root, file) });
	return (result?.messages ?? []).map((message) => message.ruleId ?? 'parse-error');
}

const screen = 'src/routes/admin/example/+page.svelte';
const component = 'src/lib/components/Example.svelte';

describe('provider SDKs', () => {
	it.each(['openai', '@anthropic-ai/sdk', '@mistralai/mistralai', 'ai', '@ai-sdk/openai'])(
		'cannot be imported from %s anywhere in the web app',
		async (from) => {
			expect(await flagged(`import x from '${from}';`, 'src/lib/server/model.ts')).toEqual([
				'no-restricted-imports'
			]);
			expect(
				await flagged(
					`<script lang="ts">import x from '${from}';</script>`,
					'src/routes/+page.svelte'
				)
			).toEqual(['no-restricted-imports']);
			expect(await flagged(`import x from '${from}';`, 'src/lib/motion/burst.ts')).toEqual([
				'no-restricted-imports'
			]);
		}
	);
});

describe('GSAP', () => {
	const script = (from: string) => `<script lang="ts">import { gsap } from '${from}';</script>`;

	it.each(['gsap', 'gsap/ScrollTrigger', 'gsap/dist/Flip'])(
		'cannot be imported from %s in a screen, a component or a module',
		async (from) => {
			expect(await flagged(script(from), screen)).toEqual(['no-restricted-imports']);
			expect(await flagged(script(from), component)).toEqual(['no-restricted-imports']);
			expect(await flagged(`import { gsap } from '${from}';`, 'src/lib/format.ts')).toEqual([
				'no-restricted-imports'
			]);
		}
	);

	it.each(['gsap', 'gsap/ScrollTrigger'])(
		'can be imported from %s inside lib/motion',
		async (from) => {
			expect(await flagged(`import { gsap } from '${from}';`, 'src/lib/motion/burst.ts')).toEqual(
				[]
			);
			expect(await flagged(script(from), 'src/lib/motion/Burst.svelte')).toEqual([]);
		}
	);

	it('does not stop other imports', async () => {
		expect(await flagged(`import { onMount } from 'svelte';`, 'src/lib/format.ts')).toEqual([]);
	});
});

describe('the icon package', () => {
	const script = (from: string) => `<script lang="ts">import Check from '${from}';</script>`;

	it.each(['@lucide/svelte', '@lucide/svelte/icons/check'])(
		'cannot be imported from %s in a screen, a component or the motion folder',
		async (from) => {
			expect(await flagged(script(from), screen)).toEqual(['no-restricted-imports']);
			expect(await flagged(script(from), component)).toEqual(['no-restricted-imports']);
			expect(await flagged(`import Check from '${from}';`, 'src/lib/motion/burst.ts')).toEqual([
				'no-restricted-imports'
			]);
		}
	);

	it.each(['src/lib/components/Icon.svelte', 'src/lib/components/icons.ts'])(
		'can be imported in %s, the registry',
		async (file) => {
			const code = file.endsWith('.ts')
				? `import Check from '@lucide/svelte/icons/check';`
				: script('@lucide/svelte/icons/check');
			expect(await flagged(code, file)).toEqual([]);
		}
	);

	it('still keeps GSAP out of the registry', async () => {
		expect(await flagged(`import { gsap } from 'gsap';`, 'src/lib/components/icons.ts')).toEqual([
			'no-restricted-imports'
		]);
	});
});

describe('elements that a component owns', () => {
	const markup: Record<string, string> = {
		button: '<button type="button">x</button>',
		input: '<input name="x" />',
		textarea: '<textarea></textarea>',
		select: '<select><option>x</option></select>',
		label: '<label>x</label>',
		dialog: '<dialog></dialog>',
		details: '<details><summary>x</summary></details>',
		table:
			'<table><caption>x</caption><thead><tr><th>x</th></tr></thead><tbody><tr><td>x</td></tr></tbody></table>',
		svg: '<svg viewBox="0 0 1 1"><path d="M0 0" /></svg>'
	};

	it.each(Object.keys(markup))('is an error to draw <%s> in a screen', async (element) => {
		const rules = await flagged(markup[element], screen);
		expect(rules.length).toBeGreaterThan(0);
		expect(new Set(rules)).toEqual(new Set(['svelte/no-restricted-html-elements']));
	});

	it('flags every part of a select and of a table, not only the outer element', async () => {
		const select = await flagged(markup.select, screen);
		expect(select).toHaveLength(2); // select, option
		const table = await flagged(markup.table, screen);
		expect(table).toHaveLength(8); // table, caption, thead, tr, th, tbody, tr, td
	});

	it.each(Object.keys(markup))('is allowed to draw <%s> inside a component', async (element) => {
		expect(await flagged(markup[element], component)).toEqual([]);
		expect(await flagged(markup[element], 'src/lib/components/testing/Host.svelte')).toEqual([]);
	});

	it('is an error in a layout and in a module of lib outside the components, too', async () => {
		expect(await flagged(markup.button, 'src/routes/+layout.svelte')).not.toEqual([]);
		expect(await flagged(markup.button, 'src/lib/motion/Burst.svelte')).not.toEqual([]);
	});

	it('leaves links, forms and the components themselves alone', async () => {
		expect(await flagged('<a href="/x">x</a>', screen)).toEqual([]);
		expect(await flagged('<form method="POST"><p>x</p></form>', screen)).toEqual([]);
		expect(
			await flagged('<Button>x</Button><Input name="x" /><Table caption="x" />', screen)
		).toEqual([]);
	});
});

describe('a tag that is chosen at run time', () => {
	const dynamic =
		'<script lang="ts">let tag = $state("h2");</script><svelte:element this={tag}>x</svelte:element>';

	it.each(['button', 'input', 'dialog', 'table', 'select', 'textarea', 'svg', 'a'])(
		'is an error in a screen when it names <%s>',
		async (tag) => {
			const rules = await flagged(`<svelte:element this="${tag}">x</svelte:element>`, screen);
			expect(rules).toEqual(['no-restricted-syntax']);
			expect(await flagged(`<svelte:element this={'${tag}'}>x</svelte:element>`, screen)).toEqual([
				'no-restricted-syntax'
			]);
		}
	);

	it('is an error in a screen when it is a variable, too', async () => {
		expect(await flagged(dynamic, screen)).toEqual(['no-restricted-syntax']);
		expect(await flagged(dynamic, 'src/routes/+layout.svelte')).toEqual(['no-restricted-syntax']);
	});

	it('is allowed inside the components, which choose it from a fixed list', async () => {
		expect(await flagged(dynamic, component)).toEqual([]);
		expect(await flagged('<svelte:element this="button">x</svelte:element>', component)).toEqual(
			[]
		);
	});

	it('does not stop the other special elements', async () => {
		expect(await flagged('<svelte:head><title>x</title></svelte:head>', screen)).toEqual([]);
		expect(await flagged('<svelte:window onkeydown={() => {}} />', screen)).toEqual([]);
	});
});

describe('a role that makes a control', () => {
	it.each([
		'<div role="button" tabindex="0">x</div>',
		'<span role="button">x</span>',
		'<a href="/x" role="button">x</a>',
		'<div role="BUTTON">x</div>',
		'<div role="button link">x</div>',
		'<div role="link button">x</div>',
		'<div role="switch" aria-checked="false">x</div>',
		'<div role="checkbox" aria-checked="false">x</div>',
		'<div role="radio" aria-checked="false">x</div>',
		'<div role="textbox">x</div>',
		'<div role="combobox">x</div>',
		'<div role="dialog">x</div>',
		'<div role="table">x</div>',
		'<div role="progressbar">x</div>',
		"<div role={'button'}>x</div>",
		"<div role={open ? 'button' : undefined}>x</div>"
	])('is an error in a screen: %s', async (markup) => {
		const code = `<script lang="ts">let open = $state(false);</script>${markup}`;
		expect(await flagged(code, screen)).toEqual(['no-restricted-syntax']);
	});

	it.each([
		'<form role="search"><p>x</p></form>',
		'<div role="status" aria-live="polite">x</div>',
		'<div role="alert">x</div>',
		'<section role="region" aria-label="x">x</section>',
		'<ul role="list"><li>x</li></ul>',
		'<div role="presentation">x</div>',
		'<div role="buttonlike">x</div>',
		'<div class="role-button">x</div>'
	])('is not flagged for another role: %s', async (markup) => {
		expect(await flagged(markup, screen)).toEqual([]);
	});

	it('is allowed inside a component, which is where the control is made', async () => {
		expect(await flagged('<div role="button" tabindex="0">x</div>', component)).toEqual([]);
		expect(await flagged('<div role="switch" aria-checked="false">x</div>', component)).toEqual([]);
	});
});

describe('{@html}', () => {
	const html = '<script lang="ts">let html = $state("");</script>{@html html}';
	const renderedContent = 'src/lib/components/RenderedContent.svelte';

	it.each([
		screen,
		'src/routes/+layout.svelte',
		component,
		'src/lib/components/testing/Host.svelte',
		'src/lib/motion/Burst.svelte'
	])('is an error in %s', async (file) => {
		expect(await flagged(html, file)).toContain('svelte/no-at-html-tags');
	});

	it('is allowed in RenderedContent, which takes SafeHtml and nothing else', async () => {
		expect(await flagged(html, renderedContent)).toEqual([]);
	});

	it.each([
		'<!-- eslint-disable-next-line svelte/no-at-html-tags -- it is safe -->\n{@html html}',
		'<!-- eslint-disable svelte/no-at-html-tags -->\n{@html html}\n<!-- eslint-enable svelte/no-at-html-tags -->',
		'<!-- eslint-disable -->\n{@html html}'
	])('cannot be allowed by a comment, in a screen or in another component', async (comment) => {
		const code = `<script lang="ts">let html = $state("");</script>${comment.replace('{@html html}', '{@html html}')}`;
		for (const file of [screen, component]) {
			expect(await flagged(code, file)).toContain('svelte/no-at-html-tags');
		}
	});

	it('does not stop a comment that explains a line', async () => {
		expect(await flagged('<!-- the title -->\n<h2>x</h2>', screen)).toEqual([]);
	});

	it('cannot be had by writing the markup either', async () => {
		const writes = [
			'el.innerHTML = value;',
			'el.outerHTML = value;',
			'el.parentElement.innerHTML += value;',
			"el.insertAdjacentHTML('beforeend', value);"
		];
		for (const write of writes) {
			const code = `<script lang="ts">let el: HTMLElement; let value = '';\nfunction f() { ${write} }</script>`;
			expect(await flagged(code, screen), write).toEqual(['no-restricted-syntax']);
			expect(
				await flagged(`const el = document.body; const value = ''; ${write}`, 'src/lib/format.ts'),
				write
			).toEqual(['no-restricted-syntax']);
			expect(await flagged(code, component), write).toEqual([]);
		}
	});

	it('does not stop reading the markup, in a test of a component or anywhere', async () => {
		const code = 'const el = document.body; const text = el.innerHTML;';
		expect(await flagged(code, 'src/lib/format.ts')).toEqual([]);
		expect(
			await flagged('const el = document.body; el.innerHTML = "";', 'src/lib/components/X.spec.ts')
		).toEqual([]);
	});

	it('is also an error to change the element of a screen by hand', async () => {
		const code =
			'<script lang="ts">let el: HTMLElement | undefined = $state();\nfunction f() { el?.remove(); }</script><div bind:this={el}></div>';
		expect(await flagged(code, screen)).toContain('svelte/no-dom-manipulating');
	});
});

describe('a comment in a screen', () => {
	it.each([
		'<!-- eslint-disable-next-line svelte/no-restricted-html-elements -->\n<button type="button">x</button>',
		'<!-- eslint-disable svelte/no-restricted-html-elements -->\n<button type="button">x</button>',
		'<!-- eslint-disable-next-line no-restricted-syntax -->\n<div role="button">x</div>'
	])('cannot lift a restriction: %s', async (markup) => {
		const rules = await flagged(markup, screen);
		expect(
			rules.filter(
				(rule) => rule.startsWith('svelte/no-restricted') || rule.startsWith('no-restricted')
			)
		).not.toEqual([]);
	});
});

describe('{@html} and a comment in the script', () => {
	it('cannot be allowed by ESLint comments, which are ignored in a screen', async () => {
		const code =
			'<script lang="ts">/* eslint-disable svelte/no-at-html-tags */\nlet html = $state("");</script>{@html html}';
		expect(await flagged(code, screen)).toContain('svelte/no-at-html-tags');
		const line =
			'<script lang="ts">let html = $state("");\n// eslint-disable-next-line svelte/no-at-html-tags\nconst x = html;</script>{@html html}';
		expect(await flagged(line, screen)).toContain('svelte/no-at-html-tags');
	});
});

describe('the configuration of the project', () => {
	// The real configuration, not the restrictions alone: a change there that drops them
	// or lets a later entry override them shows here.
	const project = new ESLint({ cwd: root });
	const ruleOf = async (file: string, rule: string): Promise<unknown> => {
		const config = (await project.calculateConfigForFile(path.join(root, file))) as {
			rules?: Record<string, unknown>;
		};
		const setting = config.rules?.[rule];
		return Array.isArray(setting) ? (setting as unknown[])[0] : setting;
	};

	it.each([
		['svelte/no-at-html-tags', screen, 2],
		['svelte/no-restricted-html-elements', screen, 2],
		['no-restricted-syntax', screen, 2],
		['svelte/no-dom-manipulating', screen, 2],
		['svelte/comment-directive', screen, 0],
		['svelte/no-at-html-tags', 'src/lib/components/RenderedContent.svelte', 0],
		['svelte/no-at-html-tags', component, 2],
		['svelte/no-restricted-html-elements', component, 0],
		['no-restricted-syntax', component, 0],
		['no-restricted-imports', 'src/lib/format.ts', 2]
	])('sets %s for %s to level %i', async (rule, file, level) => {
		const setting = await ruleOf(file, rule);
		const active = setting !== undefined && setting !== 'off' && setting !== 0;
		expect(active ? 2 : 0, `${rule} for ${file}`).toBe(level);
	});
});
