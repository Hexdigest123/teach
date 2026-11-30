<script lang="ts">
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { pageTitle } from '#lib/brand.ts';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import DataTable from '#lib/components/DataTable.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Link from '#lib/components/Link.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import ReviewNav from '#lib/components/review/ReviewNav.svelte';
	import type { DataColumn, DataFilter } from '#lib/components/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Row = PageProps['data']['rows'][number];

	const path = $derived(resolve('/courses/[id]/review/coverage', { id: data.courseId }));
	const loading = $derived(navigating.to?.route.id === page.route.id);
	const percent = (value: number) => `${Math.round(value * 100)} %`;

	const stateLabel = {
		supplied: () => m.review_coverage_supplied(),
		short: () => m.review_coverage_short(),
		uncovered: () => m.review_coverage_uncovered()
	};
	const stateTone = { supplied: 'correct', short: 'inconclusive', uncovered: 'incorrect' } as const;

	const filters = $derived<DataFilter[]>([
		{
			id: 'state',
			label: m.review_col_state(),
			options: [
				{ value: '', label: m.author_filter_all() },
				...(['supplied', 'short', 'uncovered'] as const).map((value) => ({
					value,
					label: stateLabel[value]()
				}))
			]
		}
	]);

	const columns = $derived<DataColumn<Row>[]>([
		{
			id: 'name',
			header: m.author_col_skill(),
			rowHeader: true,
			sortable: true,
			minWidth: '12rem'
		},
		{
			id: 'examWeight',
			header: m.review_col_weight(),
			sortable: true,
			firstDirection: 'desc',
			align: 'end',
			collapse: true
		},
		{
			id: 'templates',
			header: m.review_col_templates(),
			sortable: true,
			firstDirection: 'desc',
			align: 'end',
			collapse: true
		},
		{
			id: 'variants',
			header: m.review_col_variants(),
			sortable: true,
			firstDirection: 'desc',
			align: 'end',
			collapse: true
		},
		{ id: 'sources', header: m.review_col_sources(), collapse: true },
		{ id: 'state', header: m.review_col_state() }
	]);

	const sourceName = {
		cas: () => m.study_source_cas(),
		key: () => m.study_source_key(),
		tests: () => m.study_source_tests(),
		ai: () => m.review_source_ai()
	};
	const sources = (row: Row) =>
		(Object.keys(sourceName) as (keyof typeof sourceName)[])
			.filter((source) => row.bySource[source] > 0)
			.map((source) => `${sourceName[source]()} ${row.bySource[source]}`)
			.join(', ');
</script>

<svelte:head>
	<title>{pageTitle(m.review_coverage_title())}</title>
</svelte:head>

<PageHeader level={2} size="heading" title={m.review_coverage_title()} />
<ReviewNav courseId={data.courseId} current="coverage" />

<div class="mt-6 grid gap-6">
	<ul class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label={m.review_coverage_summary()}>
		<li>
			<Card class="h-full">
				<p class="text-ink-muted">{m.review_coverage_weight()}</p>
				<p class="text-display" data-testid="covered-share">{percent(data.summary.coveredShare)}</p>
				<Chip tone={data.summary.thresholdReached ? 'correct' : 'inconclusive'}>
					{data.summary.thresholdReached
						? m.review_coverage_reached({ threshold: percent(data.summary.threshold) })
						: m.review_coverage_below({ threshold: percent(data.summary.threshold) })}
				</Chip>
			</Card>
		</li>
		<li>
			<Card class="h-full">
				<p class="text-ink-muted">{m.review_coverage_supplied_share()}</p>
				<p class="text-display" data-testid="supplied-share">
					{percent(data.summary.suppliedShare)}
				</p>
				<p class="text-caption text-ink-muted">
					{m.review_coverage_skills({ done: data.summary.supplied, total: data.summary.skills })}
				</p>
			</Card>
		</li>
		<li>
			<Card class="h-full">
				<p class="text-ink-muted">{m.review_coverage_by_source()}</p>
				<dl class="mt-2 grid grid-cols-[max-content_1fr] gap-x-4">
					{#each Object.keys(sourceName) as source (source)}
						<dt>{sourceName[source as keyof typeof sourceName]()}</dt>
						<dd class="font-medium">{data.summary.bySource[source as keyof typeof sourceName]}</dd>
					{/each}
				</dl>
			</Card>
		</li>
		<li>
			<Card class="h-full">
				<p class="text-ink-muted">{m.review_nav_flags()}</p>
				<p class="text-display">{data.openFlags}</p>
				<Link href={resolve('/courses/[id]/review/flags', { id: data.courseId })}>
					{m.review_nav_flags()}
				</Link>
			</Card>
		</li>
	</ul>

	<DataTable
		caption={m.review_coverage_caption()}
		{path}
		table={data.table}
		{columns}
		rows={data.rows}
		rowKey={(row: Row) => row.skillId}
		searchLabel={m.review_coverage_search()}
		{filters}
		{loading}
		size="dense"
	>
		{#snippet cell(row: Row, column: DataColumn<Row>)}
			{#if column.id === 'name'}
				{row.name}
			{:else if column.id === 'examWeight'}
				{percent(row.examWeight)}
			{:else if column.id === 'templates'}
				{row.approvedTemplates}
			{:else if column.id === 'variants'}
				{row.variants}{#if row.suspended > 0}
					<span class="text-ink-muted">
						({m.review_coverage_suspended({ count: row.suspended })})
					</span>
				{/if}
			{:else if column.id === 'sources'}
				{sources(row) || '–'}
			{:else}
				<Chip tone={stateTone[row.state]}>{stateLabel[row.state]()}</Chip>
			{/if}
		{/snippet}
		{#snippet empty()}
			<EmptyState icon="empty" headingLevel={3} compact title={m.review_coverage_empty()} />
		{/snippet}
	</DataTable>
</div>
