<script lang="ts">
	import { page } from '$app/state';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	const hydrated = useHydrated();
</script>

<svelte:head>
	<title>{pageTitle(m.admin_error_title())}</title>
</svelte:head>

<Card role="alert">
	<h1 class="text-heading">{m.admin_error_title()}</h1>
	<p class="mt-2 max-w-prose">{m.admin_error_text()}</p>
	<div class="mt-4">
		<Button
			variant="secondary"
			size="dense"
			disabled={!hydrated.current}
			onclick={() => location.reload()}
		>
			{m.admin_error_retry()}
		</Button>
	</div>
	<details class="mt-2 text-caption">
		<summary class="min-h-8 cursor-pointer py-1 font-medium">{m.admin_error_details()}</summary>
		<p class="mt-2 font-mono break-words text-ink-muted">
			{m.admin_error_status({ status: page.status, message: page.error?.message ?? '' })}
		</p>
	</details>
</Card>
