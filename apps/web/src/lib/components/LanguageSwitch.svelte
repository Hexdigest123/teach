<script lang="ts">
	import { resolve } from '$app/paths';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale, isLocale, locales, setLocale, type Locale } from '#lib/paraglide/runtime.js';
	import Field from './Field.svelte';
	import Select from './Select.svelte';

	interface Props {
		/**
		 * Whether someone is signed in: their language belongs to their account, so the
		 * server stores the choice first, and the page is reloaded in it afterwards.
		 */
		signedIn?: boolean;
	}

	let { signedIn = false }: Props = $props();

	const hydrated = useHydrated();

	// Each language is named in itself, whichever one is active.
	const names: Record<Locale, string> = { de: 'Deutsch', en: 'English' };
	const options = locales.map((locale) => ({ value: locale, label: names[locale], lang: locale }));

	async function saveForAccount(chosen: Locale): Promise<boolean> {
		try {
			const response = await fetch(resolve('/settings/language'), {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ locale: chosen })
			});
			return response.ok;
		} catch {
			return false;
		}
	}

	async function choose(event: Event & { currentTarget: HTMLSelectElement }) {
		const select = event.currentTarget;
		const chosen = select.value;
		if (!isLocale(chosen)) return;
		if (signedIn) {
			// The server writes the cookie with the account, so the page only has to be loaded again.
			// Without the account's yes the page stays as it is, and so does the select.
			if (await saveForAccount(chosen)) location.reload();
			else select.value = getLocale();
			return;
		}
		// Stores the choice in a cookie and reloads the page in that language.
		void setLocale(chosen);
	}
</script>

<Field label={m.language_label()} labelHidden>
	<Select
		{options}
		value={getLocale()}
		onchange={choose}
		disabled={!hydrated.current}
		size="dense"
		inline
		class="text-sm font-medium"
	/>
</Field>
