<script lang="ts">
	import { page } from '$app/state';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	const hydrated = useHydrated();
</script>

<svelte:head>
	<title>{m.settings_error_title()} · teach</title>
</svelte:head>

<Card role="alert">
	<h1 class="text-heading">{m.settings_error_title()}</h1>
	<p class="mt-2 max-w-prose">{m.settings_error_text()}</p>
	<div class="mt-4">
		<Button variant="secondary" disabled={!hydrated.current} onclick={() => location.reload()}>
			{m.settings_error_retry()}
		</Button>
	</div>
	<details class="mt-2 text-caption">
		<summary class="min-h-11 cursor-pointer py-2 font-medium">{m.settings_error_details()}</summary>
		<p class="mt-2 font-mono break-words text-ink-muted">
			{m.settings_error_status({ status: page.status, message: page.error?.message ?? '' })}
		</p>
	</details>
</Card>
