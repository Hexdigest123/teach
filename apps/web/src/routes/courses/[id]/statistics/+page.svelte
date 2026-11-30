<script lang="ts">
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Link from '#lib/components/Link.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import Table from '#lib/components/Table.svelte';
	import type { TableColumn } from '#lib/components/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Row = PageProps['data']['items'][number];

	const columns: TableColumn[] = [
		{ id: 'item', header: m.sharing_stats_item(), rowHeader: true, minWidth: '14rem' },
		{ id: 'answers', header: m.sharing_stats_answers(), align: 'end', nowrap: true },
		{ id: 'correct', header: m.sharing_stats_correct(), align: 'end', nowrap: true },
		{ id: 'median', header: m.sharing_stats_median(), align: 'end', nowrap: true, collapse: true }
	];
</script>

<svelte:head>
	<title>{pageTitle(`${m.sharing_stats_title()} · ${data.course.title}`)}</title>
</svelte:head>

<Link href={resolve('/courses/[id]', { id: data.course.id })} variant="standalone">
	{m.sharing_back()}
</Link>
<PageHeader title={m.sharing_stats_title()} class="mt-2" />

<section class="mt-6" aria-label={m.sharing_stats_caption()}>
	{#if data.items.length === 0}
		<EmptyState title={m.sharing_stats_empty()} icon="course" compact />
	{:else}
		<Table
			caption={m.sharing_stats_caption()}
			{columns}
			rows={data.items}
			rowKey={(row: Row) => row.itemId}
			density="dense"
		>
			{#snippet cell(row: Row, column: TableColumn)}
				{#if column.id === 'item'}
					<span class="[overflow-wrap:anywhere]">{row.prompt}</span>
				{:else if row.answers === null}
					{#if column.id === 'answers'}
						<span class="text-ink-muted">{m.sharing_stats_few({ min: data.minimum })}</span>
					{/if}
				{:else if column.id === 'answers'}
					{row.answers}
				{:else if column.id === 'correct'}
					{row.correctPercent} %
				{:else if column.id === 'median'}
					{row.medianSeconds === null
						? ''
						: m.sharing_stats_seconds({ seconds: row.medianSeconds })}
				{/if}
			{/snippet}
		</Table>
	{/if}
</section>
