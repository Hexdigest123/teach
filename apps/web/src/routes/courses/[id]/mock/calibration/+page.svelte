<script lang="ts">
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Chip from '#lib/components/Chip.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Link from '#lib/components/Link.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import Table from '#lib/components/Table.svelte';
	import ValidityReports from '#lib/components/quality/ValidityReports.svelte';
	import type { TableColumn } from '#lib/components/types.ts';
	import type { CalibrationRow } from '#lib/mock/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const columns = $derived([
		{ id: 'skill', header: m.mock_calibration_skill(), rowHeader: true },
		{ id: 'variants', header: m.mock_calibration_variants(), nowrap: true },
		{ id: 'exam', header: m.mock_calibration_exam(), nowrap: true },
		{ id: 'gap', header: m.mock_calibration_gap(), align: 'end' as const, nowrap: true },
		{ id: 'verdict', header: m.mock_calibration_verdict() }
	]);

	const rate = (rate: number | null, count: number) =>
		rate === null
			? m.mock_calibration_none()
			: m.mock_calibration_rate({ percent: Math.round(rate * 100), count });

	const verdictText: Record<CalibrationRow['deviation'], () => string> = {
		variants_easier: () => m.mock_calibration_easier(),
		variants_harder: () => m.mock_calibration_harder(),
		aligned: () => m.mock_calibration_aligned(),
		insufficient: () => m.mock_calibration_insufficient()
	};
</script>

<svelte:head>
	<title>{pageTitle(m.mock_page_title({ course: data.course.title }))}</title>
</svelte:head>

<Link href={resolve('/courses/[id]/mock', { id: data.course.id })} variant="standalone">
	{m.mock_result_back()}
</Link>
<PageHeader level={2} size="heading" title={m.mock_calibration_report()} />

<div class="mt-6">
	{#if data.rows.length === 0}
		<EmptyState
			title={data.calibrationTasks === 0
				? m.mock_calibration_no_tasks_title()
				: m.mock_calibration_empty_title()}
			text={data.calibrationTasks === 0
				? m.mock_calibration_no_tasks_text()
				: m.mock_calibration_empty_text()}
		/>
	{:else}
		<Table
			caption={m.mock_calibration_caption()}
			{columns}
			rows={data.rows}
			rowKey={(row: CalibrationRow) => row.skillId}
		>
			{#snippet cell(row: CalibrationRow, column: TableColumn)}
				{#if column.id === 'skill'}
					{row.name}
				{:else if column.id === 'variants'}
					{rate(row.variantRate, row.variantAttempts)}
				{:else if column.id === 'exam'}
					{rate(row.examRate, row.examAttempts)}
				{:else if column.id === 'gap'}
					{row.gap === null ? '' : m.mock_calibration_gap_value({ points: row.gap })}
				{:else}
					<Chip
						icon={row.deviation === 'aligned'
							? 'check'
							: row.deviation === 'insufficient'
								? 'info'
								: 'warning'}
					>
						{verdictText[row.deviation]()}
					</Chip>
				{/if}
			{/snippet}
		</Table>
	{/if}
</div>

{#if data.validity}
	<div class="mt-10">
		<ValidityReports report={data.validity} />
	</div>
{/if}
