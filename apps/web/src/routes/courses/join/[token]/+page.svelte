<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Link from '#lib/components/Link.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { roleLabel } from '#lib/courses/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const join = $derived(data.join);
	const refused = $derived(form !== null && form !== undefined && 'problem' in form);
</script>

<svelte:head>
	<title>{pageTitle(m.sharing_join_title())}</title>
</svelte:head>

{#if join.state === 'ready' && !refused}
	<PageHeader title={m.sharing_join_title()} />
	<section class="mt-6" aria-labelledby="join-heading">
		<Card>
			<h2 id="join-heading" class="text-heading [overflow-wrap:anywhere]">{join.courseTitle}</h2>
			<p class="mt-3">
				{#if join.inviterName === null}
					{m.sharing_join_invited_anonymous({
						course: join.courseTitle,
						role: roleLabel[join.role]()
					})}
				{:else}
					{m.sharing_join_invited({
						inviter: join.inviterName,
						course: join.courseTitle,
						role: roleLabel[join.role]()
					})}
				{/if}
			</p>
			<form method="POST" use:enhance class="mt-4">
				<Button type="submit" icon="check">{m.sharing_join_accept()}</Button>
			</form>
		</Card>
	</section>
{:else if join.state === 'wrong_account'}
	<EmptyState
		title={m.sharing_join_wrong_title()}
		text={m.sharing_join_wrong_text()}
		icon="user"
		class="mt-6"
	/>
{:else}
	<EmptyState
		title={m.sharing_join_gone_title()}
		text={m.sharing_join_gone_text()}
		icon="invitation"
		class="mt-6"
	>
		{#snippet action()}
			<Link href={resolve('/courses')} variant="standalone">{m.sharing_back()}</Link>
		{/snippet}
	</EmptyState>
{/if}
