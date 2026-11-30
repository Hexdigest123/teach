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
