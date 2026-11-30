<script lang="ts">
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { answerTypeLabel, itemStatusLabel } from '#lib/components/author/labels.ts';
	import Button from '#lib/components/Button.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import DataTable from '#lib/components/DataTable.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Link from '#lib/components/Link.svelte';
	import type { DataColumn, DataFilter } from '#lib/components/types.ts';
	import { formatMoment } from '#lib/format.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { answerTypes, itemStatuses } from '@teach/core';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Row = PageProps['data']['items'][number];

	const locale = getLocale();
	const path = $derived(resolve('/courses/[id]/author/items', { id: data.courseId }));
	const loading = $derived(navigating.to?.route.id === page.route.id);

	const all = () => ({ value: '', label: m.author_filter_all() });
	const filters = $derived<DataFilter[]>([
		{
			id: 'status',
			label: m.author_field_status(),
			options: [all(), ...itemStatuses.map((value) => ({ value, label: itemStatusLabel[value]() }))]
		},
		{
			id: 'answerType',
			label: m.author_field_answer_type(),
			options: [all(), ...answerTypes.map((value) => ({ value, label: answerTypeLabel[value]() }))]
		}
	]);

	const columns = $derived<DataColumn<Row>[]>([
		{
			id: 'prompt',
			header: m.author_col_prompt(),
			rowHeader: true,
			sortable: true,
			minWidth: '16rem'
		},
		{ id: 'status', header: m.author_field_status(), sortable: true },
		{ id: 'answerType', header: m.author_field_answer_type(), sortable: true, collapse: true },
		{ id: 'skill', header: m.author_col_skill(), sortable: true, collapse: true },
		{
			id: 'updatedAt',
			header: m.author_col_updated(),
			sortable: true,
			firstDirection: 'desc',
			collapse: true
		}
	]);

	const newHref = $derived(resolve('/courses/[id]/author/items/new', { id: data.courseId }));
</script>

<DataTable
	caption={m.author_items_caption()}
	{path}
	table={data.table}
	{columns}
	rows={data.items}
	rowKey={(row: Row) => row.id}
	searchLabel={m.author_search_items()}
	{filters}
	{loading}
	error={data.failed}
>
	{#snippet actions()}
		<Button size="dense" icon="plus" href={newHref}>{m.author_item_new()}</Button>
	{/snippet}
	{#snippet cell(row: Row, column: DataColumn<Row>)}
		{#if column.id === 'prompt'}
			<Link
				href={resolve('/courses/[id]/author/items/[itemId]', {
					id: data.courseId,
					itemId: row.id
				})}
			>
				{row.prompt}
			</Link>
		{:else if column.id === 'status'}
			<Chip tone={row.status === 'active' ? 'correct' : 'neutral'}>
				{itemStatusLabel[row.status]()}
			</Chip>
		{:else if column.id === 'answerType'}
			{answerTypeLabel[row.answerType]()}
		{:else if column.id === 'skill'}
			{row.skill ?? '–'}
		{:else}
			<time datetime={row.updatedAt}>{formatMoment(row.updatedAt, locale, data.timeZone)}</time>
		{/if}
	{/snippet}
	{#snippet empty()}
		<EmptyState icon="empty" headingLevel={3} compact title={m.author_items_empty()}>
			{#snippet action()}
				<Button size="dense" icon="plus" href={newHref}>{m.author_item_new()}</Button>
			{/snippet}
		</EmptyState>
	{/snippet}
</DataTable>
