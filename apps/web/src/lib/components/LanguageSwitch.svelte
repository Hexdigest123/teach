<script lang="ts">
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale, locales, setLocale, type Locale } from '#lib/paraglide/runtime.js';
	import Menu from './Menu.svelte';
	import MenuItem from './MenuItem.svelte';

	interface Props {
		/**
		 * Whether someone is signed in: their language belongs to their account, so the
		 * server stores the choice first, and the page is reloaded in it afterwards.
		 */
		signedIn?: boolean;
	}

	let { signedIn = false }: Props = $props();

	// Each language is named in itself, whichever one is active.
	const names: Record<Locale, string> = { de: 'Deutsch', en: 'English' };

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

	async function choose(chosen: Locale) {
		if (chosen === getLocale()) return;
		if (signedIn) {
			// The server writes the cookie with the account, so the page only has to be loaded again.
			// Without the account's yes the page stays as it is, and so does the choice shown.
			if (await saveForAccount(chosen)) location.reload();
			return;
		}
		// Stores the choice in a cookie and reloads the page in that language.
		void setLocale(chosen);
	}
</script>

<Menu label={m.language_label()} value={names[getLocale()]} icon="language">
	{#each locales as locale (locale)}
		<MenuItem lang={locale} checked={locale === getLocale()} onclick={() => choose(locale)}>
			{names[locale]}
		</MenuItem>
	{/each}
</Menu>
