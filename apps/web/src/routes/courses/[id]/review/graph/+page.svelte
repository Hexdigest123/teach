<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import DataTable from '#lib/components/DataTable.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Link from '#lib/components/Link.svelte';
	import Illustration from '#lib/components/mascot/Illustration.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import SkillMap from '#lib/components/review/SkillMap.svelte';
	import type { DataColumn, DataFilter, Notice } from '#lib/components/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { findingLabel, graphProblem } from '#lib/review/labels.ts';
	import type { SkillRow } from '#lib/server/review/graph.ts';
	import type { PageProps } from './$types';
	import SkillPanel from './SkillPanel.svelte';

	let { data, form }: PageProps = $props();

	type Row = SkillRow & { link: string };

	const path = $derived(resolve('/courses/[id]/review/graph', { id: data.course.id }));
	const loading = $derived(navigating.to?.route.id === page.route.id);
	const percent = (weight: number) => `${Math.round(weight * 1000) / 10} %`;

	/** The address of the page with another skill open: the table and its order stay as they are. */
	function hrefFor(id: string): string {
		const url = new URL(page.url.href);
		url.searchParams.set('skill', id);
		return `${url.pathname}${url.search}`;
	}

	const hrefs = $derived(
		Object.fromEntries(data.everySkill.map((skill) => [skill.id, hrefFor(skill.id)]))
	);

	const rows = $derived(data.skills.map((skill) => ({ ...skill, link: hrefs[skill.id] ?? '' })));

	const columns = $derived<DataColumn<Row>[]>([
		{
			id: 'name',
			header: m.review_col_skill(),
			rowHeader: true,
			sortable: true,
			minWidth: '12rem'
		},
		{ id: 'status', header: m.review_col_status(), sortable: true },
		{ id: 'examWeight', header: m.review_col_weight(), sortable: true, collapse: true },
		{ id: 'tasks', header: m.review_col_tasks(), sortable: true, collapse: true },
		{ id: 'passages', header: m.review_col_passages(), sortable: true, collapse: true },
		{ id: 'findings', header: m.review_col_findings(), collapse: true }
	]);
	const filters = $derived<DataFilter[]>([
		{
			id: 'status',
			label: m.review_col_status(),
			options: [
				{ value: '', label: m.review_filter_all() },
				{ value: 'draft', label: m.review_status_draft() },
				{ value: 'approved', label: m.review_status_approved() }
			]
		}
	]);

	const notice = $derived.by<Notice | null>(() => {
		if (!form) return null;
		if ('problem' in form) {
			const reason = graphProblem[form.problem as string]?.() ?? m.review_problem_invalid_form();
			const cycle = 'cycle' in form && Array.isArray(form.cycle) ? form.cycle : [];
			return {
				tone: 'error',
				text: cycle.length > 1 ? `${reason} ${cycle.join(' → ')}` : reason
			};
		}
		if (form.form === 'approve' || form.form === 'approveAll')
			return { tone: 'success', text: m.review_done_approved() };
		return { tone: 'success', text: m.review_done_saved() };
	});

	const error = $derived(data.report.findings.filter((f) => f.severity === 'error'));
	const warnings = $derived(data.report.findings.filter((f) => f.severity === 'warning'));
	const detailOthers = $derived(data.everySkill.filter((skill) => skill.id !== data.detail?.id));
</script>

<Notices {notice} reveal />

{#if data.everySkill.length === 0}
	<Card>
		<EmptyState icon="empty" title={m.review_graph_empty()} headingLevel={2}>
			{#snippet illustration()}<Illustration kind="empty" />{/snippet}
			{#snippet action()}
				<Button
					href={resolve('/courses/[id]/processing', { id: data.course.id })}
					variant="secondary"
				>
					{m.review_open_processing()}
				</Button>
			{/snippet}
		</EmptyState>
	</Card>
{:else}
	{#if data.report.findings.length > 0}
		<Card class="mb-6">
			<h2 class="text-heading">{m.review_findings_title()}</h2>
			<ul class="mt-3 grid gap-2">
				{#each [...error, ...warnings] as finding, index (index)}
					<li class="flex flex-wrap items-center gap-2">
						<Chip tone={finding.severity === 'error' ? 'incorrect' : 'inconclusive'} icon="warning">
							{findingLabel[finding.code]?.() ?? finding.code}
						</Chip>
						<span class="text-ink-muted">{finding.skills.slice(0, 6).join(', ')}</span>
					</li>
				{/each}
			</ul>
		</Card>
	{/if}

	<div class="grid items-start gap-6 xl:grid-cols-2">
		<div class="order-1 min-w-0 xl:order-2">
			{#if data.drafts > 0}
				<div class="mb-3 flex justify-end">
					<form method="POST" action="?/approveAll" use:enhance>
						<Button type="submit" size="dense" icon="check">
							{m.review_approve_all({ count: data.drafts })}
						</Button>
					</form>
				</div>
			{/if}
			<DataTable
				caption={m.review_graph_caption()}
				{path}
				table={data.table}
				{columns}
				{rows}
				rowKey={(row: Row) => row.id}
				searchLabel={m.review_search_skills()}
				{filters}
				{loading}
			>
				{#snippet cell(row: Row, column: DataColumn<Row>)}
					{#if column.id === 'name'}
						<Link href={row.link} variant="inline">
							{row.name}
						</Link>
					{:else if column.id === 'status'}
						<Chip tone={row.status === 'approved' ? 'correct' : 'neutral'}>
							{row.status === 'approved' ? m.review_status_approved() : m.review_status_draft()}
						</Chip>
					{:else if column.id === 'examWeight'}
						{percent(row.examWeight)}
					{:else if column.id === 'tasks'}
						{row.tasks}
					{:else if column.id === 'passages'}
						{row.passages}
					{:else}
						{row.findings}
					{/if}
				{/snippet}
				{#snippet empty()}
					<EmptyState icon="empty" headingLevel={3} compact title={m.review_graph_empty()}>
						{#snippet illustration()}<Illustration kind="empty" />{/snippet}
					</EmptyState>
				{/snippet}
			</DataTable>
		</div>

		<Card class="order-3 min-w-0 xl:order-1 xl:col-span-2">
			<h2 class="mb-3 text-heading">{m.review_map_title()}</h2>
			<SkillMap
				skills={data.everySkill}
				edges={data.edges}
				selected={data.detail?.id ?? null}
				{hrefs}
			/>
		</Card>
		<Card class="order-2 min-w-0 xl:order-3">
			{#if data.detail}
				<SkillPanel detail={data.detail} others={detailOthers} {hrefs} />
			{:else}
				<p class="text-ink-muted">{m.review_select_skill()}</p>
			{/if}
		</Card>
	</div>
{/if}
