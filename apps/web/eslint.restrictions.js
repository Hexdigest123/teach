/**
 * Rules that keep one implementation of each thing. They are kept apart from
 * eslint.config.js so that a test can load them without the type-aware parts
 * of the configuration and check that they flag what they should.
 */

const gsap = {
	group: ['gsap', 'gsap/*'],
	message: 'GSAP is used only inside src/lib/motion. Add the effect there and import it from there.'
};

/**
 * @param {...{ group: string[]; message: string }} patterns
 * @returns {import('eslint').Linter.RulesRecord}
 */
const noImports = (...patterns) => ({ 'no-restricted-imports': ['error', { patterns }] });

/** @type {import('eslint').Linter.Config[]} */
export const restrictions = [
	{ name: 'restrictions/imports', rules: noImports(gsap) },
	{
		name: 'restrictions/imports/motion',
		files: ['src/lib/motion/**'],
		rules: { 'no-restricted-imports': 'off' }
	}
];
