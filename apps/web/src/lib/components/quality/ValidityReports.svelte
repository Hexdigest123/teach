<script lang="ts">
	import type { EquityGroup, EquitySplit } from '@teach/core';
	import Chip from '#lib/components/Chip.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Table from '#lib/components/Table.svelte';
	import type { TableColumn } from '#lib/components/types.ts';
	import type { ValidityReport } from '#lib/quality/types.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { report }: { report: ValidityReport } = $props();

	type Finding = 'ok' | 'flag' | 'none';
	type Curve = ValidityReport['curves'][number];
	type Edge = ValidityReport['edges'][number];
	type Inference = ValidityReport['inferences'][number];
	type Bin = ValidityReport['recall']['bins'][number];

	const percent = (share: number | null) =>
		share === null ? m.quality_too_few() : m.quality_percent({ percent: Math.round(share * 100) });
	const points = (value: number | null) =>
		value === null ? '' : m.quality_points({ points: value });

	const groupName: Record<string, () => string> = {
		fast: () => m.quality_group_fast(),
		middle: () => m.quality_group_middle(),
		slow: () => m.quality_group_slow(),
		probed_known: () => m.quality_group_probed_known(),
		probed_unknown: () => m.quality_group_probed_unknown(),
		not_probed: () => m.quality_group_not_probed()
	};
	const kindName: Record<string, () => string> = {
		inferred_known: () => m.quality_kind_inferred_known(),
		blocked: () => m.quality_kind_blocked()
	};

	const groupColumns = $derived([
		{ id: 'group', header: m.quality_group(), rowHeader: true },
		{ id: 'episodes', header: m.quality_mastered(), align: 'end' as const, nowrap: true },
		{ id: 'answers', header: m.quality_answers(), align: 'end' as const, nowrap: true },
		{ id: 'accuracy', header: m.quality_accuracy(), align: 'end' as const, nowrap: true }
	]);
	const curveColumns = $derived([
		{ id: 'skill', header: m.quality_skill(), rowHeader: true },
		{ id: 'curve', header: m.quality_curve() },
		{ id: 'drop', header: m.quality_drop(), align: 'end' as const, nowrap: true },
		{ id: 'finding', header: m.quality_finding() }
	]);
	const edgeColumns = $derived([
		{ id: 'edge', header: m.quality_edge(), rowHeader: true },
		{ id: 'known', header: m.quality_failure_known(), align: 'end' as const, nowrap: true },
		{ id: 'unknown', header: m.quality_failure_unknown(), align: 'end' as const, nowrap: true },
		{ id: 'difference', header: m.quality_difference(), align: 'end' as const, nowrap: true },
		{ id: 'finding', header: m.quality_finding() }
	]);
	const inferenceColumns = $derived([
		{ id: 'kind', header: m.quality_kind(), rowHeader: true },
		{ id: 'asked', header: m.quality_probes(), align: 'end' as const, nowrap: true },
		{ id: 'accuracy', header: m.quality_accuracy(), align: 'end' as const, nowrap: true },
		{ id: 'finding', header: m.quality_finding() }
	]);
	const binColumns = $derived([
		{ id: 'bin', header: m.quality_predicted_range(), rowHeader: true, nowrap: true },
		{ id: 'answers', header: m.quality_checks(), align: 'end' as const, nowrap: true },
		{ id: 'predicted', header: m.quality_predicted(), align: 'end' as const, nowrap: true },
		{ id: 'actual', header: m.quality_actual(), align: 'end' as const, nowrap: true },
		{ id: 'finding', header: m.quality_finding() }
	]);
	const bandColumns = $derived([
		{ id: 'sittings', header: m.quality_sittings(), rowHeader: true, align: 'end' as const },
		{ id: 'below', header: m.quality_below(), align: 'end' as const, nowrap: true },
		{ id: 'within', header: m.quality_within(), align: 'end' as const, nowrap: true },
		{ id: 'above', header: m.quality_above(), align: 'end' as const, nowrap: true },
		{ id: 'miss', header: m.quality_mean_miss(), align: 'end' as const, nowrap: true },
		{ id: 'finding', header: m.quality_finding() }
	]);

	const curveText = (row: Curve) =>
		row.points
			.map((p) =>
				p.errorRate === null
					? m.quality_curve_point_none({ n: p.opportunity })
					: m.quality_curve_point({ n: p.opportunity, percent: Math.round(p.errorRate * 100) })
			)
			.join(', ');

	const curveFinding = (row: Curve): [Finding, string] =>
		row.verdict === 'flat'
			? ['flag', m.quality_curve_flat()]
			: row.verdict === 'falling'
				? ['ok', m.quality_curve_falling()]
				: ['none', m.quality_too_few()];
	const edgeFinding = (row: Edge): [Finding, string] =>
		row.verdict === 'no_value'
			? ['flag', m.quality_edge_no_value()]
			: row.verdict === 'predictive'
				? ['ok', m.quality_edge_predictive()]
				: ['none', m.quality_too_few()];
	const inferenceFinding = (row: Inference): [Finding, string] =>
		row.verdict === 'weak'
			? ['flag', m.quality_inference_weak()]
			: row.verdict === 'sound'
				? ['ok', m.quality_inference_sound()]
				: ['none', m.quality_too_few()];
	const binFinding = (row: Bin): [Finding, string] =>
		row.verdict === 'off'
			? ['flag', m.quality_recall_off({ points: row.difference ?? 0 })]
			: row.verdict === 'calibrated'
				? ['ok', m.quality_calibrated()]
				: ['none', m.quality_too_few()];
	const bandFinding = (): [Finding, string] =>
		report.band.verdict === 'off'
			? ['flag', m.quality_band_off()]
			: report.band.verdict === 'calibrated'
				? ['ok', m.quality_calibrated()]
				: ['none', m.quality_too_few()];
	const splitFinding = (split: EquitySplit<string>): [Finding, string] =>
		split.verdict === 'gap'
			? ['flag', m.quality_equity_gap({ points: split.gap ?? 0 })]
			: split.verdict === 'even'
				? ['ok', m.quality_equity_even({ points: split.gap ?? 0 })]
				: ['none', m.quality_too_few()];

	const icons = { ok: 'check', flag: 'warning', none: 'info' } as const;
</script>

{#snippet finding([kind, text]: [Finding, string])}
	<Chip icon={icons[kind]}>{text}</Chip>
{/snippet}

{#snippet split(title: string, caption: string, data: EquitySplit<string>)}
	<div class="grid gap-2">
		<div class="flex flex-wrap items-center gap-3">
			<h4 class="text-body font-semibold">{title}</h4>
			{@render finding(splitFinding(data))}
		</div>
		{#if data.groups.length === 0}
			<p class="text-body text-ink-muted">{m.quality_equity_no_groups()}</p>
		{:else}
			<Table
				{caption}
				columns={groupColumns}
				rows={data.groups}
				rowKey={(row: EquityGroup<string>) => row.group}
				density="dense"
			>
				{#snippet cell(row: EquityGroup<string>, column: TableColumn)}
					{#if column.id === 'group'}
						{groupName[row.group]?.() ?? row.group}
					{:else if column.id === 'episodes'}
						{row.episodes}
					{:else if column.id === 'answers'}
						{row.answers}
					{:else}
						{percent(row.accuracy)}
					{/if}
				{/snippet}
			</Table>
		{/if}
	</div>
{/snippet}

<div class="grid gap-10">
	<section aria-labelledby="quality-equity" class="grid gap-4">
		<h3 id="quality-equity" class="text-heading">{m.quality_equity_heading()}</h3>
		{#if report.equity.episodes === 0}
			<EmptyState title={m.quality_equity_empty_title()} text={m.quality_equity_empty_text()} />
		{:else}
			{@render split(m.quality_split_pace(), m.quality_split_pace_caption(), report.equity.pace)}
			{@render split(
				m.quality_split_diagnosis(),
				m.quality_split_diagnosis_caption(),
				report.equity.diagnosis
			)}
		{/if}
	</section>

	<section aria-labelledby="quality-curves" class="grid gap-4">
		<h3 id="quality-curves" class="text-heading">{m.quality_curves_heading()}</h3>
		{#if report.curves.length === 0}
			<EmptyState title={m.quality_curves_empty_title()} text={m.quality_curves_empty_text()} />
		{:else}
			<Table
				caption={m.quality_curves_caption()}
				columns={curveColumns}
				rows={report.curves}
				rowKey={(row: Curve) => row.skillId}
			>
				{#snippet cell(row: Curve, column: TableColumn)}
					{#if column.id === 'skill'}
						{row.name}
					{:else if column.id === 'curve'}
						{curveText(row)}
					{:else if column.id === 'drop'}
						{points(row.drop)}
					{:else}
						{@render finding(curveFinding(row))}
					{/if}
				{/snippet}
			</Table>
		{/if}
	</section>

	<section aria-labelledby="quality-edges" class="grid gap-4">
		<h3 id="quality-edges" class="text-heading">{m.quality_edges_heading()}</h3>
		{#if report.edges.length === 0}
			<EmptyState title={m.quality_edges_empty_title()} text={m.quality_edges_empty_text()} />
		{:else}
			<Table
				caption={m.quality_edges_caption()}
				columns={edgeColumns}
				rows={report.edges}
				rowKey={(row: Edge) => `${row.from}>${row.to}`}
			>
				{#snippet cell(row: Edge, column: TableColumn)}
					{#if column.id === 'edge'}
						{m.quality_edge_value({ from: row.fromName, to: row.toName })}
					{:else if column.id === 'known'}
						{m.quality_rate_of({ rate: percent(row.knownFailure), count: row.knownAnswers })}
					{:else if column.id === 'unknown'}
						{m.quality_rate_of({ rate: percent(row.unknownFailure), count: row.unknownAnswers })}
					{:else if column.id === 'difference'}
						{points(row.difference)}
					{:else}
						{@render finding(edgeFinding(row))}
					{/if}
				{/snippet}
			</Table>
		{/if}
	</section>

	<section aria-labelledby="quality-inferences" class="grid gap-4">
		<h3 id="quality-inferences" class="text-heading">{m.quality_inferences_heading()}</h3>
		{#if report.inferences.length === 0}
			<EmptyState
				title={m.quality_inferences_empty_title()}
				text={m.quality_inferences_empty_text()}
			/>
		{:else}
			<Table
				caption={m.quality_inferences_caption()}
				columns={inferenceColumns}
				rows={report.inferences}
				rowKey={(row: Inference) => row.kind}
			>
				{#snippet cell(row: Inference, column: TableColumn)}
					{#if column.id === 'kind'}
						{kindName[row.kind]?.() ?? row.kind}
					{:else if column.id === 'asked'}
						{row.asked}
					{:else if column.id === 'accuracy'}
						{percent(row.accuracy)}
					{:else}
						{@render finding(inferenceFinding(row))}
					{/if}
				{/snippet}
			</Table>
		{/if}
	</section>

	<section aria-labelledby="quality-recall" class="grid gap-4">
		<div class="flex flex-wrap items-center gap-3">
			<h3 id="quality-recall" class="text-heading">{m.quality_recall_heading()}</h3>
			{#if report.recall.error !== null}
				<Chip>{m.quality_recall_error({ points: report.recall.error })}</Chip>
			{/if}
		</div>
		{#if report.recall.bins.length === 0}
			<EmptyState title={m.quality_recall_empty_title()} text={m.quality_recall_empty_text()} />
		{:else}
			<Table
				caption={m.quality_recall_caption()}
				columns={binColumns}
				rows={report.recall.bins}
				rowKey={(row: Bin) => String(row.low)}
			>
				{#snippet cell(row: Bin, column: TableColumn)}
					{#if column.id === 'bin'}
						{m.quality_range({ low: row.low, high: row.high })}
					{:else if column.id === 'answers'}
						{row.answers}
					{:else if column.id === 'predicted'}
						{percent(row.predicted)}
					{:else if column.id === 'actual'}
						{percent(row.actual)}
					{:else}
						{@render finding(binFinding(row))}
					{/if}
				{/snippet}
			</Table>
		{/if}
	</section>

	<section aria-labelledby="quality-band" class="grid gap-4">
		<h3 id="quality-band" class="text-heading">{m.quality_band_heading()}</h3>
		{#if report.band.sittings === 0}
			<EmptyState title={m.quality_band_empty_title()} text={m.quality_band_empty_text()} />
		{:else}
			<Table
				caption={m.quality_band_caption()}
				columns={bandColumns}
				rows={[report.band]}
				rowKey={() => 'band'}
			>
				{#snippet cell(row: ValidityReport['band'], column: TableColumn)}
					{#if column.id === 'sittings'}
						{row.sittings}
					{:else if column.id === 'below'}
						{percent(row.below)}
					{:else if column.id === 'within'}
						{percent(row.within)}
					{:else if column.id === 'above'}
						{percent(row.above)}
					{:else if column.id === 'miss'}
						{points(row.meanMiss)}
					{:else}
						{@render finding(bandFinding())}
					{/if}
				{/snippet}
			</Table>
		{/if}
	</section>
</div>
