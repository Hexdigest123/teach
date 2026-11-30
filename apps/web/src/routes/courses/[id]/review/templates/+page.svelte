<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { pageTitle } from '#lib/brand.ts';
	import { answerTypeLabel, templateStatusLabel } from '#lib/components/author/labels.ts';
	import Alert from '#lib/components/Alert.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import DataTable from '#lib/components/DataTable.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Link from '#lib/components/Link.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import ReviewNav from '#lib/components/review/ReviewNav.svelte';
	import { reviewProblemText } from '#lib/components/review/labels.ts';
	import type { DataColumn, DataFilter } from '#lib/components/types.ts';
	import { formatMoment } from '#lib/format.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { reportLabel } from '#lib/components/author/labels.ts';
	import { reviewStatuses, type TemplateStatus } from '@teach/core';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	type Row = PageProps['data']['templates'][number];

	const locale = getLocale();
	const path = $derived(resolve('/courses/[id]/review/templates', { id: data.courseId }));
	const loading = $derived(navigating.to?.route.id === page.route.id);
	let starting = $state(false);

	const filters = $derived<DataFilter[]>([
		{
			id: 'status',
			label: m.author_field_status(),
			options: [
				{ value: '', label: m.author_filter_all() },
				...reviewStatuses.map((value) => ({ value, label: templateStatusLabel[value]() }))
			]
		}
	]);

	const columns = $derived<DataColumn<Row>[]>([
		{ id: 'prompt', header: m.author_col_prompt(), rowHeader: true, minWidth: '16rem' },
		{ id: 'skill', header: m.author_col_skill(), sortable: true, collapse: true },
		{ id: 'status', header: m.author_field_status(), sortable: true, collapse: true },
		{ id: 'report', header: m.author_col_report(), collapse: true },
		{
			id: 'impact',
			header: m.review_col_impact(),
			sortable: true,
			firstDirection: 'desc',
			collapse: true
		},
		{ id: 'answerType', header: m.author_field_answer_type(), sortable: true, collapse: true },
		{
			id: 'updatedAt',
			header: m.author_col_updated(),
			sortable: true,
			firstDirection: 'desc',
			collapse: true
		}
	]);

	const tone = (status: TemplateStatus) =>
		status === 'validated' ? 'correct' : status === 'rejected' ? 'incorrect' : 'neutral';
	const reportTone = (report: string) =>
		report === 'passed' ? 'correct' : report === 'failed' ? 'incorrect' : 'inconclusive';
	const count = (status: string) => data.counts[status] ?? 0;
</script>

<svelte:head>
	<title>{pageTitle(m.review_templates_title())}</title>
</svelte:head>

<PageHeader level={2} size="heading" title={m.review_templates_title()} />
<ReviewNav courseId={data.courseId} current="templates" />

<div class="mt-6 grid gap-6">
	<div class="flex flex-wrap items-center gap-2">
		{#each reviewStatuses as status (status)}
			<Chip tone={tone(status)}>{templateStatusLabel[status]()}: {count(status)}</Chip>
		{/each}
		<Chip tone="correct">{templateStatusLabel.approved()}: {count('approved')}</Chip>
	</div>

	{#if form?.refusal}
		<Alert tone="error">{reviewProblemText[form.refusal]()}</Alert>
	{/if}

	<Card as="section" aria-labelledby="bulk-heading">
		<h2 id="bulk-heading" class="text-heading">{m.review_bulk_heading()}</h2>
		{#if data.clean.count === 0}
			<p class="mt-2 text-ink-muted">{m.review_bulk_none()}</p>
		{:else}
			<p class="mt-2">{m.review_bulk_clean({ count: data.clean.count })}</p>
			<p class="text-ink-muted">{m.review_bulk_sample({ count: data.clean.sample })}</p>
			<form
				method="POST"
				action="?/bulk"
				class="mt-4"
				use:enhance={() => {
					starting = true;
					return async ({ update }) => {
						await update();
						starting = false;
					};
				}}
			>
				<Button type="submit" size="dense" loading={starting}>{m.review_bulk_start()}</Button>
			</form>
		{/if}
	</Card>

	<DataTable
		caption={m.review_templates_caption()}
		{path}
		table={data.table}
		{columns}
		rows={data.templates}
		rowKey={(row: Row) => row.id}
		searchLabel={m.author_search_templates()}
		{filters}
		{loading}
		error={data.failed}
		size="dense"
	>
		{#snippet cell(row: Row, column: DataColumn<Row>)}
			{#if column.id === 'prompt'}
				<Link
					href={resolve('/courses/[id]/review/templates/[templateId]', {
						id: data.courseId,
						templateId: row.id
					})}
				>
					{row.prompt}
				</Link>
			{:else if column.id === 'status'}
				<Chip tone={tone(row.status)}>{templateStatusLabel[row.status]()}</Chip>
			{:else if column.id === 'report'}
				{#if row.report}
					<Chip tone={reportTone(row.report)}>{reportLabel[row.report]?.() ?? row.report}</Chip>
				{:else}
					<span aria-hidden="true">–</span>
					<span class="sr-only">{m.author_report_none()}</span>
				{/if}
			{:else if column.id === 'answerType'}
				{answerTypeLabel[row.answerType as keyof typeof answerTypeLabel]()}
			{:else if column.id === 'skill'}
				{row.skill ?? '–'}
			{:else if column.id === 'impact'}
				{row.impact.toFixed(2)}
			{:else}
				<time datetime={row.updatedAt}>{formatMoment(row.updatedAt, locale, data.timeZone)}</time>
			{/if}
		{/snippet}
		{#snippet empty()}
			<EmptyState icon="empty" headingLevel={3} compact title={m.review_templates_empty()} />
		{/snippet}
	</DataTable>

	{#if data.openFlags > 0}
		<p>
			<Link href={resolve('/courses/[id]/review/flags', { id: data.courseId })}>
				{m.review_open_flags({ count: data.openFlags })}
			</Link>
		</p>
	{/if}
</div>
