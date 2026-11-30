import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import ts from 'typescript-eslint';
import { providerSdks } from './eslint.provider-sdks.js';

export default defineConfig(
	// apps/web lints itself with the Svelte rules.
	// Python environments and the Lean build of Mathlib (services/lean/project/.lake) ship JavaScript of their own.
	globalIgnores([
		'**/node_modules/',
		'**/.lake/',
		'**/.venv/',
		'apps/web/',
		'docs/',
		'packages/db/migrations/'
	]),
	js.configs.recommended,
	ts.configs.recommendedTypeChecked,
	prettier,
	{
		languageOptions: {
			parserOptions: { projectService: true },
			globals: { ...globals.node }
		},
		rules: {
			// typescript-eslint advises against no-undef in TypeScript projects.
			'no-undef': 'off'
		}
	},
	{
		// Configuration files at the root belong to no TypeScript project.
		files: ['*.js'],
		extends: [ts.configs.disableTypeChecked]
	},
	{
		// Only the model gateway talks to a provider. core has its own, stricter import rule below.
		ignores: ['packages/llm/**'],
		rules: {
			'no-restricted-imports': ['error', { patterns: [providerSdks] }]
		}
	},
	{
		// core does no input or output and reads no clock or random source, so its
		// functions can be replayed over the attempt log. Its tsconfig removes the
		// ambient globals; these rules cover imports and the remaining built-ins.
		files: ['packages/core/src/**/*.ts'],
		ignores: ['**/*.test.ts'],
		rules: {
			'no-restricted-imports': [
				'error',
				{
					patterns: [
						{
							regex: '^(?!\\.{1,2}/)',
							message: 'core imports only its own modules. Pure libraries are allowed here by name.'
						}
					]
				}
			],
			'no-restricted-properties': [
				'error',
				{ object: 'Date', property: 'now', message: 'Pass the time in as an argument.' },
				{
					object: 'Math',
					property: 'random',
					message: 'Pass a seeded generator in as an argument.'
				}
			],
			'no-restricted-syntax': [
				'error',
				{
					selector: "NewExpression[callee.name='Date'][arguments.length=0]",
					message: 'Pass the time in as an argument.'
				}
			]
		}
	}
);
