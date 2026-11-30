<script lang="ts">
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { pageTitle } from '#lib/brand.ts';
	import Chip from '#lib/components/Chip.svelte';
	import DataTable from '#lib/components/DataTable.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Link from '#lib/components/Link.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { flagKindLabel, flagStatusLabel } from '#lib/components/review/labels.ts';
	import ReviewNav from '#lib/components/review/ReviewNav.svelte';
	import type { DataColumn, DataFilter } from '#lib/components/types.ts';
	import { formatMoment } from '#lib/format.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { flagKinds, flagStatuses, type FlagStatus } from '@teach/core';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Row = PageProps['data']['flags'][number];

	const locale = getLocale();
	const path = $derived(resolve('/courses/[id]/review/flags', { id: data.courseId }));
	const loading = $derived(navigating.to?.route.id === page.route.id);

	const filters = $derived<DataFilter[]>([
		{
			id: 'status',
			label: m.author_field_status(),
			options: [
				{ value: '', label: m.author_filter_all() },
				...flagStatuses.map((value) => ({ value, label: flagStatusLabel[value]() }))
			]
		},
		{
			id: 'kind',
			label: m.review_col_kind(),
			options: [
				{ value: '', label: m.author_filter_all() },
				...flagKinds.map((value) => ({ value, label: flagKindLabel[value]() }))
			]
		}
	]);

	const columns = $derived<DataColumn<Row>[]>([
		{ id: 'item', header: m.review_col_item(), rowHeader: true, sortable: true, minWidth: '16rem' },
		{ id: 'kind', header: m.review_col_kind(), sortable: true },
		{ id: 'status', header: m.author_field_status(), sortable: true },
		{ id: 'note', header: m.review_col_note(), collapse: true },
		{
			id: 'createdAt',
			header: m.review_col_flagged(),
			sortable: true,
			firstDirection: 'desc',
			collapse: true
		}
	]);

	const tone = (status: FlagStatus) =>
		status === 'open' ? 'inconclusive' : status === 'accepted' ? 'correct' : 'neutral';
</script>

<svelte:head>
	<title>{pageTitle(m.review_flags_title())}</title>
</svelte:head>

<PageHeader level={2} size="heading" title={m.review_flags_title()} />
<ReviewNav courseId={data.courseId} current="flags" />

<div class="mt-6">
	<DataTable
		caption={m.review_flags_caption()}
		{path}
		table={data.table}
		{columns}
		rows={data.flags}
		rowKey={(row: Row) => row.id}
		searchLabel={m.review_flags_search()}
		{filters}
		{loading}
		error={data.failed}
		size="dense"
	>
		{#snippet cell(row: Row, column: DataColumn<Row>)}
			{#if column.id === 'item'}
				<Link
					href={resolve('/courses/[id]/review/flags/[flagId]', {
						id: data.courseId,
						flagId: row.id
					})}
				>
					{row.itemPrompt}
				</Link>
			{:else if column.id === 'kind'}
				{flagKindLabel[row.kind]()}
			{:else if column.id === 'status'}
				<Chip tone={tone(row.status)}>{flagStatusLabel[row.status]()}</Chip>
				{#if row.itemStatus === 'suspended'}
					<Chip>{m.author_status_suspended()}</Chip>
				{/if}
			{:else if column.id === 'note'}
				{row.note || '–'}
			{:else}
				<time datetime={row.createdAt}>{formatMoment(row.createdAt, locale, data.timeZone)}</time>
			{/if}
		{/snippet}
		{#snippet empty()}
			<EmptyState icon="empty" headingLevel={3} compact title={m.review_flags_empty()} />
		{/snippet}
	</DataTable>
</div>
