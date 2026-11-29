import { onMount } from 'svelte';

/**
 * False on the server and until the component is interactive in the browser.
 * A control that only works with JavaScript stays disabled while this is
 * false, so that nobody uses it before it can react.
 */
export function useHydrated(): { readonly current: boolean } {
	let hydrated = $state(false);
	onMount(() => {
		hydrated = true;
	});
	return {
		get current() {
			return hydrated;
		}
	};
}
