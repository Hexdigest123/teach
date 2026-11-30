import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';
import adapter from '@sveltejs/adapter-bun';
import { sveltekit } from '@sveltejs/kit/vite';

// Tests that use PostgreSQL and Redis read their addresses from the .env at the
// repository root. Variables that are already set, as in CI, win.
const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export default defineConfig({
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
			env: { dir: '../..' }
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
