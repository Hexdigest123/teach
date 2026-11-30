<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { themeCookie, themes, type Theme } from '#lib/theme.ts';
	import type { IconName } from './icons.ts';
	import Menu from './Menu.svelte';
	import MenuItem from './MenuItem.svelte';

	let { theme }: { theme: Theme } = $props();

	const labels: Record<Theme, () => string> = {
		system: () => m.theme_system(),
		light: () => m.theme_light(),
		dark: () => m.theme_dark()
	};
	const iconOf: Record<Theme, IconName> = {
		system: 'theme-system',
		light: 'theme-light',
		dark: 'theme-dark'
	};

	// What was chosen on this page; until then, what the server says.
	let chosen = $state<Theme | null>(null);
	const current = $derived(chosen ?? theme);

	const maxAgeSeconds = 400 * 24 * 60 * 60;

	function choose(option: Theme) {
		chosen = option;
		document.documentElement.dataset.theme = option;
		// The server reads this cookie, so the next page arrives in the chosen theme.
		const secure = location.protocol === 'https:' ? '; Secure' : '';
		document.cookie = `${themeCookie}=${option}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax${secure}`;
	}
</script>

<Menu label={m.theme_label()} value={labels[current]()} icon={iconOf[current]}>
	{#each themes as option (option)}
		<MenuItem icon={iconOf[option]} checked={option === current} onclick={() => choose(option)}>
			{labels[option]()}
		</MenuItem>
	{/each}
</Menu>
