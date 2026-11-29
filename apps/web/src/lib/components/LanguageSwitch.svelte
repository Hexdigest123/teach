<script lang="ts">
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale, isLocale, locales, setLocale, type Locale } from '#lib/paraglide/runtime.js';

	const hydrated = useHydrated();

	// Each language is named in itself, whichever one is active.
	const names: Record<Locale, string> = { de: 'Deutsch', en: 'English' };

	function choose(event: Event & { currentTarget: HTMLSelectElement }) {
		const chosen = event.currentTarget.value;
		// Stores the choice in a cookie and reloads the page in that language.
		if (isLocale(chosen)) void setLocale(chosen);
	}
</script>

<label>
	<span class="sr-only">{m.language_label()}</span>
	<select
		value={getLocale()}
		onchange={choose}
		disabled={!hydrated.current}
		class="min-h-10 rounded-control border-2 border-line-strong bg-surface-raised px-2 text-sm font-medium text-ink disabled:text-ink-muted"
	>
		{#each locales as locale (locale)}
			<option value={locale} lang={locale}>{names[locale]}</option>
		{/each}
	</select>
</label>
