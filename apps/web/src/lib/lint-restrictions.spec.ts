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
