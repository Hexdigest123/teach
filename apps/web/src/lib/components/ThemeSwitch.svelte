<script lang="ts">
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { parseTheme, themeCookie, themes, type Theme } from '#lib/theme.ts';

	let { theme }: { theme: Theme } = $props();

	const hydrated = useHydrated();

	const labels: Record<Theme, () => string> = {
		system: () => m.theme_system(),
		light: () => m.theme_light(),
		dark: () => m.theme_dark()
	};

	const maxAgeSeconds = 400 * 24 * 60 * 60;

	function choose(event: Event & { currentTarget: HTMLSelectElement }) {
		const chosen = parseTheme(event.currentTarget.value);
		document.documentElement.dataset.theme = chosen;
		// The server reads this cookie, so the next page arrives in the chosen theme.
		const secure = location.protocol === 'https:' ? '; Secure' : '';
		document.cookie = `${themeCookie}=${chosen}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax${secure}`;
	}
</script>

<label>
	<span class="sr-only">{m.theme_label()}</span>
	<select
		value={theme}
		onchange={choose}
		disabled={!hydrated.current}
		class="min-h-10 rounded-control border-2 border-line-strong bg-surface-raised px-2 text-sm font-medium text-ink disabled:text-ink-muted"
	>
		{#each themes as option (option)}
			<option value={option}>{labels[option]()}</option>
		{/each}
	</select>
</label>
