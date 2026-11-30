<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Link from '#lib/components/Link.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const done = $derived(form !== null && form !== undefined && 'done' in form);
	const invalid = $derived(
		!data.valid || (form !== null && form !== undefined && 'problem' in form)
	);
</script>

<svelte:head>
	<title>{pageTitle(m.unsubscribe_title())}</title>
</svelte:head>

{#if invalid}
	<EmptyState title={m.unsubscribe_invalid()} icon="mail" class="mt-6" />
{:else if done}
	<EmptyState title={m.unsubscribe_done()} icon="check" class="mt-6">
		{#snippet action()}
			<Link href={resolve('/settings/notifications')} variant="standalone">
				{m.unsubscribe_settings()}
			</Link>
		{/snippet}
	</EmptyState>
{:else}
	<PageHeader title={m.unsubscribe_title()} />
	<section class="mt-6" aria-labelledby="unsubscribe-heading">
		<Card>
			<h2 id="unsubscribe-heading" class="sr-only">{m.unsubscribe_title()}</h2>
			<form method="POST" use:enhance>
				<Button type="submit" icon="check">{m.unsubscribe_confirm()}</Button>
			</form>
		</Card>
	</section>
{/if}
