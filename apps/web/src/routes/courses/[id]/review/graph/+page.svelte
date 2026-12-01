<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Disclosure from '#lib/components/Disclosure.svelte';
	import DataTable from '#lib/components/DataTable.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Link from '#lib/components/Link.svelte';
	import Illustration from '#lib/components/mascot/Illustration.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import SkillMap from '#lib/components/review/SkillMap.svelte';
	import type { DataColumn, DataFilter, Notice } from '#lib/components/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { groupFindings } from '#lib/review/findings.ts';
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

	const findings = $derived(groupFindings(data.report.findings));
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
	{#if findings.length > 0}
		<Card class="mb-6">
			<h2 class="text-heading">{m.review_findings_title()}</h2>
			<ul class="mt-3 grid gap-3">
				{#each findings as group (group.code)}
					<li class="grid justify-items-start gap-1">
						<Chip tone={group.severity === 'error' ? 'incorrect' : 'inconclusive'} icon="warning">
							{findingLabel[group.code]?.() ?? group.code}
						</Chip>
						{#if group.skills.length > 0}
							<Disclosure summary={m.review_findings_show({ count: group.skills.length })}>
								<ul class="grid gap-x-6 gap-y-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
									{#each group.skills as skill (skill.id)}
										<li>
											<Link href={hrefs[skill.id] ?? ''} variant="inline">{skill.name}</Link>
										</li>
									{/each}
								</ul>
							</Disclosure>
						{/if}
					</li>
				{/each}
			</ul>
		</Card>
	{/if}

	<!-- The map has the whole width until a skill is open; then the skill stands next to it. -->
	<div
		class={[
			'grid items-start gap-6',
			data.detail && 'xl:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)]'
		]}
	>
		<Card class="min-w-0">
			<div class="mb-3 flex flex-wrap items-start justify-between gap-3">
				<div class="grid max-w-3xl gap-1">
					<h2 class="text-heading">{m.review_map_title()}</h2>
					<p class="text-ink-muted">{m.review_map_help()}</p>
				</div>
				{#if data.drafts > 0}
					<form method="POST" action="?/approveAll" use:enhance>
						<Button type="submit" size="dense" icon="check">
							{m.review_approve_all({ count: data.drafts })}
						</Button>
					</form>
				{/if}
			</div>
			<SkillMap
				skills={data.everySkill}
				edges={data.edges}
				selected={data.detail?.id ?? null}
				{hrefs}
			/>
		</Card>
		{#if data.detail}
			<!-- Next to the map on a wide screen it stays in view while the map scrolls. -->
			<Card class="min-w-0 xl:sticky xl:top-4 xl:max-h-[calc(100dvh-2rem)] xl:overflow-y-auto">
				<SkillPanel detail={data.detail} others={detailOthers} {hrefs} />
			</Card>
		{/if}
	</div>

	<section class="mt-8" aria-labelledby="skill-list-heading">
		<h2 id="skill-list-heading" class="mb-3 text-heading">{m.review_list_title()}</h2>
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
	</section>
{/if}
