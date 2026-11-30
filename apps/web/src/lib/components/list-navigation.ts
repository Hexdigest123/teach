/**
 * The keys of a list that has one active entry, shared by the menu and the
 * listbox: which entry a key moves to, and what typing letters finds.
 */

export type NavigationKey = 'ArrowDown' | 'ArrowUp' | 'Home' | 'End' | 'PageDown' | 'PageUp';

export const navigationKeys: readonly string[] = [
	'ArrowDown',
	'ArrowUp',
	'Home',
	'End',
	'PageDown',
	'PageUp'
];

export function isNavigationKey(key: string): key is NavigationKey {
	return navigationKeys.includes(key);
}

/**
 * The index a key moves to, among the entries that can be chosen. `enabled`
 * has one flag per entry; `current` may be -1 when nothing is active yet.
 * Arrow keys stop at the ends of the list instead of wrapping, as a listbox
 * does; a menu asks for wrapping.
 */
export function moveIndex(
	key: NavigationKey,
	current: number,
	enabled: readonly boolean[],
	wrap = false
): number {
	const indexes = enabled.flatMap((on, index) => (on ? [index] : []));
	if (indexes.length === 0) return -1;
	const first = indexes[0];
	const last = indexes[indexes.length - 1];
	const position = indexes.indexOf(current);
	switch (key) {
		case 'Home':
			return first;
		case 'End':
			return last;
		case 'PageDown':
			return indexes[Math.min(indexes.length - 1, Math.max(position, 0) + 5)];
		case 'PageUp':
			return indexes[Math.max(0, (position === -1 ? 0 : position) - 5)];
		case 'ArrowDown': {
			if (position === -1) return first;
			if (position === indexes.length - 1) return wrap ? first : last;
			return indexes[position + 1];
		}
		case 'ArrowUp': {
			if (position === -1) return last;
			if (position === 0) return wrap ? last : first;
			return indexes[position - 1];
		}
	}
}

/** What typing finds: the next entry whose label starts with what was typed. */
export function typeahead(
	typed: string,
	labels: readonly string[],
	enabled: readonly boolean[],
	current: number
): number {
	const needle = typed.toLocaleLowerCase();
	if (needle === '') return -1;
	// The same letter again and again walks through the entries with that letter.
	const repeated = [...needle].every((letter) => letter === needle[0]);
	const search = repeated ? needle[0] : needle;
	const count = labels.length;
	const start = repeated ? current + 1 : Math.max(current, 0);
	for (let step = 0; step < count; step++) {
		const index = (start + step) % count;
		if (enabled[index] && labels[index].toLocaleLowerCase().startsWith(search)) return index;
	}
	return -1;
}

/** A printable key that starts or continues typing ahead. */
export function isTypingKey(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>) {
	return (
		event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey
	);
}

/** Collects typed letters and forgets them after a pause. */
export function createTypeBuffer(delay = 600) {
	let typed = '';
	let timer: ReturnType<typeof setTimeout> | undefined;
	return {
		add(letter: string): string {
			typed += letter;
			clearTimeout(timer);
			timer = setTimeout(() => (typed = ''), delay);
			return typed;
		},
		clear() {
			clearTimeout(timer);
			typed = '';
		}
	};
}
