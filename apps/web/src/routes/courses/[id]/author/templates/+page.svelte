<script lang="ts">
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import {
		answerTypeLabel,
		reportLabel,
		templateStatusLabel
	} from '#lib/components/author/labels.ts';
	import Button from '#lib/components/Button.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import DataTable from '#lib/components/DataTable.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Link from '#lib/components/Link.svelte';
	import type { DataColumn, DataFilter } from '#lib/components/types.ts';
	import { formatMoment } from '#lib/format.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { answerTypes, templateStatuses, type TemplateStatus } from '@teach/core';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Row = PageProps['data']['templates'][number];

	const locale = getLocale();
	const path = $derived(resolve('/courses/[id]/author/templates', { id: data.courseId }));
	const loading = $derived(navigating.to?.route.id === page.route.id);

	const all = () => ({ value: '', label: m.author_filter_all() });
	const filters = $derived<DataFilter[]>([
		{
			id: 'status',
			label: m.author_field_status(),
			options: [
				all(),
				...templateStatuses.map((value) => ({ value, label: templateStatusLabel[value]() }))
			]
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
		{ id: 'report', header: m.author_col_report(), collapse: true },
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

	const tone = (status: TemplateStatus) =>
		status === 'approved' || status === 'validated'
			? 'correct'
			: status === 'rejected'
				? 'incorrect'
				: 'neutral';
	const reportTone = (report: string) =>
		report === 'passed' ? 'correct' : report === 'failed' ? 'incorrect' : 'inconclusive';
	const newHref = $derived(resolve('/courses/[id]/author/templates/new', { id: data.courseId }));
</script>

<DataTable
	caption={m.author_templates_caption()}
	{path}
	table={data.table}
	{columns}
	rows={data.templates}
	rowKey={(row: Row) => row.id}
	searchLabel={m.author_search_templates()}
	{filters}
	{loading}
	error={data.failed}
>
	{#snippet actions()}
		<Button size="dense" icon="plus" href={newHref}>{m.author_template_new()}</Button>
	{/snippet}
	{#snippet cell(row: Row, column: DataColumn<Row>)}
		{#if column.id === 'prompt'}
			<Link
				href={resolve('/courses/[id]/author/templates/[templateId]', {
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
			{answerTypeLabel[row.answerType]()}
		{:else if column.id === 'skill'}
			{row.skill ?? '–'}
		{:else}
			<time datetime={row.updatedAt}>{formatMoment(row.updatedAt, locale, data.timeZone)}</time>
		{/if}
	{/snippet}
	{#snippet empty()}
		<EmptyState icon="empty" headingLevel={3} compact title={m.author_templates_empty()}>
			{#snippet action()}
				<Button size="dense" icon="plus" href={newHref}>{m.author_template_new()}</Button>
			{/snippet}
		</EmptyState>
	{/snippet}
</DataTable>
