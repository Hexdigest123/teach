<script lang="ts">
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import DataTable from '#lib/components/DataTable.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Illustration from '#lib/components/mascot/Illustration.svelte';
	import Link from '#lib/components/Link.svelte';
	import ProgressBar from '#lib/components/ProgressBar.svelte';
	import type { DataColumn } from '#lib/components/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Row = PageProps['data']['skills'][number] & { link: string };

	const path = $derived(resolve('/courses/[id]/review/weights', { id: data.course.id }));
	const loading = $derived(navigating.to?.route.id === page.route.id);
	const hrefs = $derived(
		Object.fromEntries(
			data.skills.map((skill) => [
				skill.id,
				`${resolve('/courses/[id]/review/graph', { id: data.course.id })}?skill=${skill.id}`
			])
		)
	);
	const rows = $derived(data.skills.map((skill) => ({ ...skill, link: hrefs[skill.id] ?? '' })));
	const percent = (weight: number) => `${Math.round(weight * 1000) / 10} %`;

	const columns = $derived<DataColumn<Row>[]>([
		{
			id: 'name',
			header: m.review_col_skill(),
			rowHeader: true,
			sortable: true,
			minWidth: '14rem'
		},
		{ id: 'weight', header: m.review_col_weight(), sortable: true, minWidth: '12rem' }
	]);
</script>

<DataTable
	caption={m.review_weights_caption()}
	{path}
	table={data.table}
	{columns}
	{rows}
	rowKey={(row: Row) => row.id}
	searchLabel={m.review_search_skills()}
	{loading}
>
	{#snippet cell(row: Row, column: DataColumn<Row>)}
		{#if column.id === 'name'}
			<Link href={row.link} variant="inline">
				{row.name}
			</Link>
		{:else}
			<div class="flex items-center gap-3">
				<div class="w-40 shrink-0">
					<ProgressBar
						done={Math.round(row.weight * 20)}
						total={20}
						label={m.review_weight_of({ name: row.name })}
					/>
				</div>
				<span class="w-14 text-end tabular-nums">{percent(row.weight)}</span>
			</div>
		{/if}
	{/snippet}
	{#snippet empty()}
		<EmptyState icon="empty" headingLevel={3} compact title={m.review_weights_empty()}>
			{#snippet illustration()}<Illustration kind="empty" />{/snippet}
		</EmptyState>
	{/snippet}
</DataTable>
