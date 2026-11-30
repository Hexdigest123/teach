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

/**
 * Elements that a component owns. A screen that draws one itself makes a second
 * version of it, so these are errors anywhere outside src/lib/components. Each
 * group names the component to use. <a> is not here: a plain text link inside
 * running prose is fine, and everywhere else the Link component is preferred.
 * <form> is not here either: it carries no look of its own.
 */
const owned = [
	{ elements: ['button'], message: 'Use <Button>, which is also a link when it has an href.' },
	{
		elements: ['input'],
		message:
			'Use <Input>, <Checkbox>, <Switch> or <RadioGroup>. A hidden value is <Input type="hidden">.'
	},
	{ elements: ['textarea'], message: 'Use <Textarea>.' },
	{ elements: ['select', 'option', 'optgroup'], message: 'Use <Select> with its options prop.' },
	{
		elements: ['label'],
		message: 'Use <Field> around a control; Checkbox, Switch and RadioGroup carry their own label.'
	},
	{ elements: ['dialog'], message: 'Use <Dialog>.' },
	{ elements: ['details', 'summary'], message: 'Use <Disclosure>.' },
	{
		elements: ['table', 'caption', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'colgroup', 'col'],
		message: 'Use <Table>: it has the caption, the headers, the scrolling frame and the states.'
	},
	{
		elements: ['svg'],
		message:
			'Use <Icon name="..." />, or <Logo>. A new icon is added to src/lib/components/icons.ts.'
	}
];

/** @type {import('eslint').Linter.Config[]} */
export const restrictions = [
	{
		name: 'restrictions/elements',
		files: ['src/**/*.svelte'],
		ignores: ['src/lib/components/**'],
		rules: { 'svelte/no-restricted-html-elements': ['error', ...owned] }
	},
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
