import type { IconName } from './icons.ts';

// The shapes that screens hand to the components. They live here, and not in the
// components, so that a screen can import them without going through a .svelte file.

export interface TableColumn {
	id: string;
	header: string;
	/** The cells of this column name their row for assistive technology: the first column, usually. */
	rowHeader?: boolean;
	/** The header is a button; the table does not sort itself, it says so through onsort. */
	sortable?: boolean;
	/** The cells of this column do not wrap. */
	nowrap?: boolean;
	align?: 'start' | 'end';
	/** The least width of the column, as a CSS length such as "15rem". */
	minWidth?: string;
	/** The header is read and not shown, as for a column of buttons. */
	headerHidden?: boolean;
}

export interface TableSort {
	column: string;
	direction: 'ascending' | 'descending';
}

export interface SelectOption {
	value: string;
	label: string;
	/** The language of the label, when it is not the language of the page. */
	lang?: string;
	disabled?: boolean;
}

/** Options under a heading, such as the time zones of a region. */
export interface SelectGroup {
	label: string;
	options: SelectOption[];
}

export interface RadioOption {
	value: string;
	label: string;
	/** Help under the label. Not shown in the segmented layout. */
	hint?: string;
	disabled?: boolean;
}

export interface SubNavItem {
	href: string;
	label: string;
	/** This is the page that is open. */
	current?: boolean;
	icon?: IconName;
}

/** One message about the screen: a kind, and a sentence that says it. */
export interface Notice {
	tone: 'info' | 'success' | 'warning' | 'error';
	text: string;
}
