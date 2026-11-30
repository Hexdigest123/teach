<script lang="ts">
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { parseTheme, themeCookie, themes, type Theme } from '#lib/theme.ts';
	import Field from './Field.svelte';
	import Select from './Select.svelte';

	let { theme }: { theme: Theme } = $props();

	const hydrated = useHydrated();

	const labels: Record<Theme, () => string> = {
		system: () => m.theme_system(),
		light: () => m.theme_light(),
		dark: () => m.theme_dark()
	};
	const options = $derived(themes.map((option) => ({ value: option, label: labels[option]() })));

	const maxAgeSeconds = 400 * 24 * 60 * 60;

	function choose(event: Event & { currentTarget: HTMLSelectElement }) {
		const chosen = parseTheme(event.currentTarget.value);
		document.documentElement.dataset.theme = chosen;
		// The server reads this cookie, so the next page arrives in the chosen theme.
		const secure = location.protocol === 'https:' ? '; Secure' : '';
		document.cookie = `${themeCookie}=${chosen}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax${secure}`;
	}
</script>

<Field label={m.theme_label()} labelHidden>
	<Select
		{options}
		value={theme}
		onchange={choose}
		disabled={!hydrated.current}
		size="dense"
		inline
		class="text-sm font-medium"
	/>
</Field>
