import { getContext, setContext } from 'svelte';

/** What an item of a menu can ask of the menu around it. */
export interface MenuContext {
	close: () => void;
}

const key = Symbol('menu');

export function setMenuContext(context: MenuContext): void {
	setContext(key, context);
}

export function getMenuContext(): MenuContext | undefined {
	return getContext<MenuContext | undefined>(key);
}
