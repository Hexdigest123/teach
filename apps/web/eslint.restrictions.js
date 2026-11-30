/**
 * Rules that keep one implementation of each thing. They are kept apart from
 * eslint.config.js so that a test can load them without the type-aware parts
 * of the configuration and check that they flag what they should.
 */

const gsap = {
	group: ['gsap', 'gsap/*'],
	message: 'GSAP is used only inside src/lib/motion. Add the effect there and import it from there.'
};

const icons = {
	group: ['@lucide/svelte', '@lucide/svelte/*'],
	message:
		'Screens do not import the icon package. Add the icon to src/lib/components/icons.ts and use <Icon name="..." />.'
};

/**
 * @param {...{ group: string[]; message: string }} patterns
 * @returns {import('eslint').Linter.RulesRecord}
 */
const noImports = (...patterns) => ({ 'no-restricted-imports': ['error', { patterns }] });

/** @type {import('eslint').Linter.Config[]} */
export const restrictions = [
	{ name: 'restrictions/imports', rules: noImports(gsap, icons) },
	{
		name: 'restrictions/imports/motion',
		files: ['src/lib/motion/**'],
		rules: noImports(icons)
	},
	{
		name: 'restrictions/imports/icons',
		files: ['src/lib/components/Icon.svelte', 'src/lib/components/icons.ts'],
		rules: noImports(gsap)
	}
];
