<script lang="ts">
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import Button from '#lib/components/Button.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import DataTable from '#lib/components/DataTable.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Link from '#lib/components/Link.svelte';
	import type { DataColumn, DataFilter } from '#lib/components/types.ts';
	import { skillKindLabel, skillStatusLabel } from '#lib/components/author/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { skillKinds, skillStatuses } from '@teach/core';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Row = PageProps['data']['skills'][number];

	const path = $derived(resolve('/courses/[id]/author/skills', { id: data.courseId }));
	const loading = $derived(navigating.to?.route.id === page.route.id);

	const all = () => ({ value: '', label: m.author_filter_all() });
	const filters = $derived<DataFilter[]>([
		{
			id: 'status',
			label: m.author_field_status(),
			options: [
				all(),
				...skillStatuses.map((value) => ({ value, label: skillStatusLabel[value]() }))
			]
		},
		{
			id: 'kind',
			label: m.author_field_kind(),
			options: [all(), ...skillKinds.map((value) => ({ value, label: skillKindLabel[value]() }))]
		}
	]);

	const columns = $derived<DataColumn<Row>[]>([
		{ id: 'name', header: m.author_col_name(), rowHeader: true, minWidth: '14rem' },
		{ id: 'slug', header: m.author_field_slug(), sortable: true, collapse: true },
		{ id: 'kind', header: m.author_field_kind(), sortable: true, collapse: true },
		{ id: 'status', header: m.author_field_status(), sortable: true },
		{ id: 'examWeight', header: m.author_field_exam_weight(), sortable: true, collapse: true },
		{ id: 'templates', header: m.author_col_templates(), sortable: true, collapse: true },
		{ id: 'items', header: m.author_col_items(), collapse: true }
	]);

	const newHref = $derived(resolve('/courses/[id]/author/skills/new', { id: data.courseId }));
	const percent = (weight: number) => `${Math.round(weight * 1000) / 10} %`;
</script>

<DataTable
	caption={m.author_skills_caption()}
	{path}
	table={data.table}
	{columns}
	rows={data.skills}
	rowKey={(row: Row) => row.id}
	searchLabel={m.author_search_skills()}
	{filters}
	{loading}
	error={data.failed}
>
	{#snippet actions()}
		<Button size="dense" icon="plus" href={newHref}>{m.author_skill_new()}</Button>
	{/snippet}
	{#snippet cell(row: Row, column: DataColumn<Row>)}
		{#if column.id === 'name'}
			<Link
				href={resolve('/courses/[id]/author/skills/[skillId]', {
					id: data.courseId,
					skillId: row.id
				})}
			>
				{row.name}
			</Link>
		{:else if column.id === 'slug'}
			<span class="font-mono">{row.slug}</span>
		{:else if column.id === 'kind'}
			{skillKindLabel[row.kind]()}
		{:else if column.id === 'status'}
			<Chip tone={row.status === 'approved' ? 'correct' : 'neutral'}>
				{skillStatusLabel[row.status]()}
			</Chip>
		{:else if column.id === 'examWeight'}
			{percent(row.examWeight)}
		{:else if column.id === 'templates'}
			{row.templates}
		{:else}
			{row.items}
		{/if}
	{/snippet}
	{#snippet empty()}
		<EmptyState icon="empty" headingLevel={3} compact title={m.author_skills_empty()}>
			{#snippet action()}
				<Button size="dense" icon="plus" href={newHref}>{m.author_skill_new()}</Button>
			{/snippet}
		</EmptyState>
	{/snippet}
</DataTable>
