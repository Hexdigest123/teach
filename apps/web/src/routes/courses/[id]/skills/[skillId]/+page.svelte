<script lang="ts">
	import { resolve } from '$app/paths';
	import { navigating } from '$app/state';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import SelfAssessedMarker from '#lib/components/proof/SelfAssessedMarker.svelte';
	import DataTable from '#lib/components/DataTable.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Illustration from '#lib/components/mascot/Illustration.svelte';
	import CourseSections from '#lib/components/progress/CourseSections.svelte';
	import {
		confidenceLabel,
		modeLabel,
		outcomeLabel,
		returnsText,
		sourceLabel,
		statusLabel
	} from '#lib/components/progress/labels.ts';
	import NumbersCard from '#lib/components/progress/NumbersCard.svelte';
	import StatusNode from '#lib/components/progress/StatusNode.svelte';
	import type { DataColumn, DataFilter } from '#lib/components/types.ts';
	import Link from '#lib/components/Link.svelte';
	import { formatMoment } from '#lib/format.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { HistoryRow } from '#lib/server/progress/types.ts';
	import type { UnmetRule } from '#lib/server/progress/unmet.ts';
	import { attemptModes, attemptOutcomes } from '@teach/core';
	import type { PageProps } from './$types';

	let { data, params }: PageProps = $props();

	const locale = getLocale();
	const skill = $derived(data.skill);
	const href = (id: string) =>
		resolve('/courses/[id]/skills/[skillId]', { id: data.course.id, skillId: id });
	const path = $derived(href(skill.id));
	// The study screens are the player's; their address is built from the course until it is typed here.
	const study = $derived(`${resolve('/courses/[id]', { id: data.course.id })}/study`);

	const unmetText = (rule: UnmetRule): string => {
		switch (rule.code) {
			case 'introduce':
				return m.progress_unmet_introduce();
			case 'confirm':
				return m.progress_unmet_confirm();
			case 'attempts':
				return m.progress_unmet_attempts({ missing: rule.missing });
			case 'recent':
				return m.progress_unmet_recent({ missing: rule.missing });
			case 'practice_variants':
				return m.progress_unmet_practice_variants({ missing: rule.missing });
			case 'correct':
				return m.progress_unmet_correct({ missing: rule.missing });
			case 'days':
				return m.progress_unmet_days({ missing: rule.missing });
			case 'variants':
				return m.progress_unmet_variants({ missing: rule.missing });
			case 'level':
				return m.progress_unmet_level();
			case 'confidence':
				return m.progress_unmet_confidence();
			case 'gap':
				return m.progress_unmet_gap({ days: rule.days });
		}
	};

	const columns = $derived<DataColumn<HistoryRow>[]>([
		{
			id: 'time',
			header: m.progress_history_when(),
			sortable: true,
			nowrap: true,
			rowHeader: true
		},
		{ id: 'mode', header: m.progress_history_mode() },
		{ id: 'outcome', header: m.progress_history_outcome() },
		{ id: 'source', header: m.progress_history_source(), collapse: true },
		{ id: 'confidence', header: m.progress_history_confidence(), collapse: true },
		{ id: 'hint', header: m.progress_history_hint(), align: 'end', collapse: true }
	]);
	const filters = $derived<DataFilter[]>([
		{
			id: 'mode',
			label: m.progress_filter_mode(),
			options: [
				{ value: '', label: m.progress_filter_all() },
				...attemptModes.map((mode) => ({ value: mode, label: modeLabel[mode]?.() ?? mode }))
			]
		},
		{
			id: 'outcome',
			label: m.progress_filter_outcome(),
			options: [
				{ value: '', label: m.progress_filter_all() },
				...attemptOutcomes.map((outcome) => ({
					value: outcome,
					label: outcomeLabel[outcome]?.() ?? outcome
				}))
			]
		}
	]);
	const loading = $derived(
		navigating.to?.route.id === '/courses/[id]/skills/[skillId]' &&
			navigating.to.params?.skillId === params.skillId
	);
	// The time zone of the person is applied by the server when it formats; here the browser's own is right.
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
</script>

<svelte:head>
	<title>{pageTitle(m.progress_page_title({ course: data.course.title, page: skill.name }))}</title>
</svelte:head>

<CourseSections course={data.course} current="skills">
	<Link href={resolve('/courses/[id]/skills', { id: data.course.id })} variant="standalone">
		{m.progress_skill_back()}
	</Link>
	<div class="mt-3 flex flex-wrap items-center gap-4">
		<StatusNode
			status={skill.status}
			fragile={skill.fragile}
			progress={skill.returnProgress}
			size="lg"
		/>
		<div class="grid gap-1">
			<h2 class="text-display">{skill.name}</h2>
			<p class="flex flex-wrap items-center gap-2">
				<span class="font-bold">{statusLabel[skill.status]()}</span>
				{#if skill.fragile}<Chip icon="info">{m.progress_status_fragile()}</Chip>{/if}
				{#if skill.inferred}<Chip>{m.progress_status_inferred()}</Chip>{/if}
				{#each skill.sources as source (source)}<Chip>{sourceLabel[source]()}</Chip>{/each}
				{#if skill.selfAssessed}<SelfAssessedMarker />{/if}
				{#if skill.returnsInDays !== null}<span>{returnsText(skill.returnsInDays)}</span>{/if}
			</p>
		</div>
	</div>

	<div class="mt-6 grid grid-cols-[minmax(0,1fr)] gap-8">
		<section aria-labelledby="unmet-heading">
			<Card>
				<h3 id="unmet-heading" class="text-heading">{m.progress_skill_unmet_title()}</h3>
				{#if data.unmet.length === 0}
					<p class="mt-3">{m.progress_skill_met()}</p>
				{:else}
					<ul class="mt-3 grid list-disc gap-1 ps-5">
						{#each data.unmet as rule (rule.code)}
							<li>{unmetText(rule)}</li>
						{/each}
					</ul>
				{/if}
				{#if data.needs.length > 0 || data.unlocks.length > 0 || data.confusable.length > 0}
					<dl class="mt-4 grid [grid-template-columns:max-content_minmax(0,1fr)] gap-3">
						{#each [{ title: m.progress_skill_needs_title(), list: data.needs }, { title: m.progress_skill_unlocks_title(), list: data.unlocks }, { title: m.progress_skill_confusable_title(), list: data.confusable }] as group (group.title)}
							{#if group.list.length > 0}
								<dt class="text-ink-muted">{group.title}</dt>
								<dd class="flex flex-wrap gap-2">
									{#each group.list as other (other.id)}
										<a class="related" href={href(other.id)}>
											<StatusNode status={other.status} size="sm" />
											<span>{other.name}</span>
										</a>
									{/each}
								</dd>
							{/if}
						{/each}
					</dl>
				{/if}
				<div class="mt-4 flex flex-wrap gap-3" role="group" aria-label={m.progress_skill_actions()}>
					<Button href={`${study}?skill=${skill.id}&mode=practice`} icon="edit">
						{m.progress_skill_practise()}
					</Button>
					{#if skill.status === 'unseen' && skill.needs.length > 0}
						<Button href={`${study}?skill=${skill.id}&mode=introduce&anyway=1`} variant="secondary">
							{m.progress_skill_introduce()}
						</Button>
					{/if}
				</div>
			</Card>
		</section>

		<section aria-labelledby="skill-numbers-heading">
			<h3 id="skill-numbers-heading" class="text-heading">{m.progress_skill_numbers_title()}</h3>
			<div class="mt-4 grid gap-4 md:grid-cols-3">
				<NumbersCard kind="delayed" value={data.numbers.delayed} headingLevel={4} />
				<NumbersCard kind="variants" value={data.numbers.variants} headingLevel={4} />
				<NumbersCard kind="calibration" value={data.numbers.calibration} headingLevel={4} />
			</div>
		</section>

		<section aria-labelledby="history-heading">
			<h3 id="history-heading" class="text-heading">{m.progress_history_title()}</h3>
			<div class="mt-4">
				<DataTable
					caption={m.progress_history_caption()}
					{path}
					table={data.historyTable}
					{columns}
					rows={data.history}
					rowKey={(row: HistoryRow) => row.id}
					searchLabel={m.progress_history_search()}
					{filters}
					{loading}
					size="regular"
				>
					{#snippet cell(row: HistoryRow, column: DataColumn<HistoryRow>)}
						{#if column.id === 'time'}
							<time datetime={row.at}>{formatMoment(row.at, locale, zone)}</time>
						{:else if column.id === 'mode'}
							{modeLabel[row.mode]?.() ?? row.mode}
						{:else if column.id === 'outcome'}
							{outcomeLabel[row.outcome]?.() ?? row.outcome}
						{:else if column.id === 'source'}
							{row.source === null ? '' : sourceLabel[row.source]()}
						{:else if column.id === 'confidence'}
							{row.confidence === null ? '' : (confidenceLabel[row.confidence]?.() ?? '')}
						{:else}
							{row.hintRung === 0 ? '' : row.hintRung}
						{/if}
					{/snippet}
					{#snippet empty()}
						<EmptyState
							title={m.progress_history_empty_title()}
							text={m.progress_history_empty_text()}
							headingLevel={4}
							compact
						>
							{#snippet illustration()}<Illustration kind="empty" />{/snippet}
						</EmptyState>
					{/snippet}
				</DataTable>
			</div>
		</section>
	</div>
</CourseSections>

<style>
	.related {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		min-height: 32px;
		padding: 0.125rem 0.625rem 0.125rem 0.375rem;
		border: 2px solid var(--line);
		border-radius: 9999px;
		color: inherit;
		text-decoration: none;
	}

	.related:hover {
		background-color: var(--surface-sunken);
	}
</style>
