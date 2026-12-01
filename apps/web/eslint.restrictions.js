/**
 * Rules that keep one implementation of each thing. They are kept apart from
 * eslint.config.js so that a test can load them without the type-aware parts
 * of the configuration and check that they flag what they should.
 */

import { providerSdks } from '../../eslint.provider-sdks.js';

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

/**
 * Roles that a component owns. A div with one of them is a control that was
 * drawn by hand, without the keys, the states and the focus of the component.
 * Roles for landmarks and live regions are not here: a screen may use them.
 */
const widgetRoles = [
	'button',
	'checkbox',
	'switch',
	'radio',
	'radiogroup',
	'textbox',
	'searchbox',
	'combobox',
	'listbox',
	'option',
	'spinbutton',
	'slider',
	'dialog',
	'alertdialog',
	'table',
	'grid',
	'row',
	'gridcell',
	'cell',
	'columnheader',
	'rowheader',
	'progressbar'
].join('|');

// A role is a list of words, so `button link` names a button as well.
const widgetRole = `/(^|\\s)(${widgetRoles})(\\s|$)/i`;

const markupMessage =
	'Markup reaches a page only through <RenderedContent>, which takes sanitised HTML and nothing else.';

/** Ways to put markup into the page by writing it, which {@html} would otherwise be the only one of. */
const markupWrites = [
	{
		selector:
			"AssignmentExpression[left.type='MemberExpression'][left.property.name=/^(inner|outer)HTML$/]",
		message: markupMessage
	},
	{
		selector: "CallExpression[callee.property.name='insertAdjacentHTML']",
		message: markupMessage
	}
];

/**
 * What a screen may not write in its markup, besides the elements above: a tag
 * that is chosen at run time, and a role that turns an element into a control.
 */
const screenSyntax = [
	{
		selector: "SvelteElement[kind='special'][name.name='svelte:element']",
		message:
			'A tag that is chosen at run time is drawn only inside src/lib/components. Give the screen a component that takes the choice as a prop.'
	},
	{
		selector: `SvelteAttribute[key.name='role'] > SvelteLiteral[value=${widgetRole}]`,
		message:
			'A role does not make a control. Use <Button>, <Input>, <Checkbox>, <Switch>, <RadioGroup>, <Select>, <Dialog>, <Table> or <ProgressBar>.'
	},
	{
		selector: `SvelteAttribute[key.name='role'] Literal[value=${widgetRole}]`,
		message:
			'A role does not make a control. Use <Button>, <Input>, <Checkbox>, <Switch>, <RadioGroup>, <Select>, <Dialog>, <Table> or <ProgressBar>.'
	},
	...markupWrites
];

/** @type {import('eslint').Linter.Config[]} */
export const restrictions = [
	{
		name: 'restrictions/elements',
		files: ['src/**/*.svelte'],
		ignores: ['src/lib/components/**'],
		rules: {
			'svelte/no-restricted-html-elements': ['error', ...owned],
			'no-restricted-syntax': ['error', ...screenSyntax]
		}
	},
	{
		name: 'restrictions/markup-writes',
		files: ['src/**/*.ts'],
		ignores: ['src/lib/components/**'],
		rules: { 'no-restricted-syntax': ['error', ...markupWrites] }
	},
	{
		// {@html} writes what it is given into the page. Only RenderedContent has it, and
		// it takes SafeHtml. A comment in a .svelte file cannot lift a rule, so nobody
		// opts out of these: ESLint ignores the comments in the script, and the plugin's
		// comment-directive rule, which reads the ones in the markup, is off. What a
		// component needs is switched off by name below.
		name: 'restrictions/html',
		files: ['src/**/*.svelte'],
		linterOptions: { noInlineConfig: true },
		rules: {
			'svelte/comment-directive': 'off',
			'svelte/no-at-html-tags': 'error',
			'svelte/no-dom-manipulating': 'error'
		}
	},
	{
		name: 'restrictions/html/rendered-content',
		files: ['src/lib/components/RenderedContent.svelte'],
		rules: { 'svelte/no-at-html-tags': 'off' }
	},
	{
		// The link of these components is an address that the caller has resolved, or an
		// external one that is not resolved at all. The skill map draws its links in SVG, where a
		// Link component cannot go.
		name: 'restrictions/links',
		files: ['src/lib/components/{Button,Link,ManageNav,MenuItem,SubNav,review/SkillMap}.svelte'],
		rules: { 'svelte/no-navigation-without-resolve': 'off' }
	},
	{ name: 'restrictions/imports', rules: noImports(gsap, icons, providerSdks) },
	{
		name: 'restrictions/imports/motion',
		files: ['src/lib/motion/**'],
		rules: noImports(icons, providerSdks)
	},
	{
		name: 'restrictions/imports/icons',
		files: ['src/lib/components/Icon.svelte', 'src/lib/components/icons.ts'],
		rules: noImports(gsap, providerSdks)
	}
];
