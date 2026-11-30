import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { playwright } from '@vitest/browser-playwright';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';
import adapter from '@sveltejs/adapter-bun';
import { sveltekit } from '@sveltejs/kit/vite';

// Tests that use PostgreSQL and Redis read their addresses from the .env at the
// repository root. Variables that are already set, as in CI, win.
const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

// The page for an answer that the app cannot render (src/error.html) has its style inline, because
// nothing else is loaded when it is made. The policy allows exactly that style, by its hash, which is
// taken from the file here so that a change of the page cannot leave an old hash behind.
const errorPageStyles = [
	...readFileSync(new URL('./src/error.html', import.meta.url), 'utf8').matchAll(
		/<style[^>]*>([\s\S]*?)<\/style>/g
	)
].map(([, css]): `sha256-${string}` => {
	const digest = createHash('sha256')
		.update(css ?? '')
		.digest('base64');
	return `sha256-${digest}`;
});

export default defineConfig({
	// The component tests run in a browser. Vite bundles the dependencies of the files it has met,
	// and when a later file brings one it has not seen it reloads the page, which drops the runner
	// of the tests under way. These are the ones the components bring, listed so that a cold cache
	// bundles them all at once; a new icon is covered by the pattern.
	optimizeDeps: {
		include: [
			'@lucide/svelte/icons/*',
			'@simplewebauthn/browser',
			// The answer inputs: the math editor and its parser, and the code editor.
			'mathlive',
			'@cortex-js/compute-engine',
			'@codemirror/view',
			'@codemirror/state',
			'@codemirror/commands',
			'@codemirror/language',
			'@codemirror/lang-python',
			'@lezer/highlight'
		]
	},
	build: {
		// A font is a file of its own, so that `font-src` does not have to allow `data:`.
		assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined)
	},
	plugins: [
		tailwindcss(),
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter(),
			// One .env at the repository root serves every workspace. This is where
			// the dev server and the build look; the built server gets it from Bun.
			env: { dir: '../..' },
			// What a page may load and do. SvelteKit adds a nonce to the scripts it writes into a
			// page, so the one that starts the app runs and no other inline script does.
			csp: {
				mode: 'auto',
				directives: {
					'default-src': ['self'],
					'script-src': ['self'],
					// Style sheets are files. Inline `style` attributes are allowed and nothing else inline:
					// KaTeX writes them into every formula, and Svelte writes them for `style:` on the
					// server. An attribute cannot run a script, nor add a rule that selects other elements.
					'style-src': ['self', ...errorPageStyles],
					'style-src-attr': ['unsafe-inline'],
					'img-src': ['self', 'data:'],
					'font-src': ['self'],
					'connect-src': ['self'],
					'object-src': ['none'],
					'base-uri': ['self'],
					'form-action': ['self'],
					'frame-ancestors': ['none']
				}
			}
		}),

		// Compiler options live in project.inlang/paraglide.config.js.
		paraglideVitePlugin({ project: './project.inlang' })
	],
	test: {
		expect: { requireAssertions: true },
		// Most files make a database of their own before their first test, and a test that makes
		// a second instance does it again; with all files starting at once that takes seconds.
		testTimeout: 30_000,
		hookTimeout: 30_000,
		projects: [
			{
				// Components are tested in a real browser: focus, dialogs and keys are the browser's.
				extends: './vite.config.ts',
				test: {
					name: 'client',
					include: ['src/**/*.svelte.{test,spec}.{js,ts}'],
					setupFiles: ['./src/lib/components/browser-setup.ts'],
					browser: {
						enabled: true,
						headless: true,
						provider: playwright(),
						instances: [{ browser: 'chromium' }]
					}
				}
			},
			{
				extends: './vite.config.ts',
				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			}
		]
	}
});
