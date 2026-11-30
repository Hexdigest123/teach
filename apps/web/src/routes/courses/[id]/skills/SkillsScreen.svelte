<script lang="ts">
	import { resolve } from '$app/paths';
	import { navigating } from '$app/state';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import DataTable from '#lib/components/DataTable.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Illustration from '#lib/components/mascot/Illustration.svelte';
	import CourseSections from '#lib/components/progress/CourseSections.svelte';
	import { percentOf } from '#lib/components/progress/format.ts';
	import { returnsText, sourceLabel, statusLabel } from '#lib/components/progress/labels.ts';
	import SelfAssessedMarker from '#lib/components/proof/SelfAssessedMarker.svelte';
	import SkillMap from '#lib/components/progress/SkillMap.svelte';
	import SkillPath from '#lib/components/progress/SkillPath.svelte';
	import StatusNode from '#lib/components/progress/StatusNode.svelte';
	import SubNav from '#lib/components/SubNav.svelte';
	import type { DataColumn, DataFilter, SubNavItem } from '#lib/components/types.ts';
	import { formatDay } from '#lib/format.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { SkillView } from '#lib/server/progress/assemble.ts';
	import { learnerStatuses, outcomeSources } from '@teach/core';
	import type { SkillsData } from '#lib/server/progress/progress.ts';

	let { data }: { data: SkillsData } = $props();

	const locale = getLocale();
	const path = $derived(resolve('/courses/[id]/skills', { id: data.course.id }));
	const listPath = $derived(resolve('/courses/[id]/skills/list', { id: data.course.id }));
	const mapPath = $derived(resolve('/courses/[id]/skills/map', { id: data.course.id }));
	const skillHref = (id: string) =>
		resolve('/courses/[id]/skills/[skillId]', { id: data.course.id, skillId: id });

	const views = $derived<SubNavItem[]>([
		{ href: path, label: m.progress_view_path(), icon: 'view-path', current: data.view === 'path' },
		{
			href: listPath,
			label: m.progress_view_list(),
			icon: 'view-list',
			current: data.view === 'list'
		},
		{
			href: mapPath,
			label: m.progress_view_map(),
			icon: 'view-map',
			current: data.view === 'map'
		}
	]);

	const columns = $derived<DataColumn<SkillView>[]>([
		{ id: 'name', header: m.progress_column_name(), sortable: true, rowHeader: true },
		{ id: 'status', header: m.progress_column_status(), sortable: true },
		{
			id: 'weight',
			header: m.progress_column_weight(),
			sortable: true,
			align: 'end',
			nowrap: true
		},
		{
			id: 'due',
			header: m.progress_column_due(),
			sortable: true,
			firstDirection: 'asc',
			nowrap: true
		},
		{ id: 'sources', header: m.progress_column_sources(), collapse: true }
	]);

	const filters = $derived<DataFilter[]>([
		{
			id: 'status',
			label: m.progress_filter_status(),
			options: [
				{ value: '', label: m.progress_filter_all() },
				...learnerStatuses.map((status) => ({ value: status, label: statusLabel[status]() }))
			]
		},
		{
			id: 'source',
			label: m.progress_filter_source(),
			options: [
				{ value: '', label: m.progress_filter_all() },
				...outcomeSources.map((source) => ({ value: source, label: sourceLabel[source]() }))
			]
		}
	]);

	const loading = $derived(navigating.to?.route.id === '/courses/[id]/skills/list');

	const due = (skill: SkillView): string => {
		if (skill.dueAt === null) return m.progress_due_none();
		if (Date.parse(skill.dueAt) <= Date.now()) return m.progress_due_overdue();
		return formatDay(skill.dueAt, locale, 'UTC');
	};
</script>

<svelte:head>
	<title>
		{pageTitle(m.progress_page_title({ course: data.course.title, page: m.progress_nav_skills() }))}
	</title>
</svelte:head>

<CourseSections course={data.course} current="skills">
	{#if data.skills.length === 0}
		<EmptyState title={m.progress_skills_empty_title()} text={m.progress_skills_empty_text()}>
			{#snippet illustration()}<Illustration kind="empty" />{/snippet}
			{#snippet action()}
				<Button href={resolve('/courses/[id]', { id: data.course.id })} variant="secondary">
					{m.progress_skills_empty_action()}
				</Button>
			{/snippet}
		</EmptyState>
	{:else}
		<div class="flex flex-wrap items-center justify-between gap-3">
			<h2 class="text-heading">{m.progress_skills_title()}</h2>
			<Chip>{m.progress_skills_count({ count: data.skills.length })}</Chip>
		</div>
		<SubNav label={m.progress_views_label()} items={views} class="mt-3" />

		<div class="mt-6">
			{#if data.view === 'path'}
				<SkillPath courseId={data.course.id} stages={data.stages} edges={data.edges} />
			{:else if data.view === 'map'}
				<SkillMap courseId={data.course.id} skills={data.skills} edges={data.edges} />
			{:else}
				<DataTable
					caption={m.progress_table_caption()}
					path={listPath}
					table={data.table}
					{columns}
					rows={data.rows}
					rowKey={(skill: SkillView) => skill.id}
					searchLabel={m.progress_table_search()}
					{filters}
					{loading}
					size="regular"
				>
					{#snippet cell(skill: SkillView, column: DataColumn<SkillView>)}
						{#if column.id === 'name'}
							<a
								class="font-semibold underline-offset-4 hover:underline"
								href={skillHref(skill.id)}
							>
								{skill.name}
							</a>
							{#if skill.needs.length > 0}
								<span class="block text-caption text-ink-muted">
									{m.progress_needs_first({ name: skill.needs[0].name })}
								</span>
							{/if}
						{:else if column.id === 'status'}
							<StatusNode status={skill.status} fragile={skill.fragile} size="sm" word />
							{#if skill.returnsInDays !== null}
								<span class="block text-caption text-ink-muted">
									{returnsText(skill.returnsInDays)}
								</span>
							{/if}
						{:else if column.id === 'weight'}
							<span class="tabular-nums">{percentOf(skill.examWeight)}&nbsp;%</span>
						{:else if column.id === 'due'}
							{due(skill)}
						{:else}
							<span class="flex flex-wrap gap-1">
								{#each skill.sources as source (source)}
									<Chip>{sourceLabel[source]()}</Chip>
								{/each}
								{#if skill.selfAssessed}<SelfAssessedMarker />{/if}
							</span>
						{/if}
					{/snippet}
					{#snippet empty()}
						<EmptyState
							title={m.progress_skills_empty_title()}
							text={m.progress_skills_empty_text()}
							headingLevel={3}
							compact
						>
							{#snippet illustration()}<Illustration kind="empty" />{/snippet}
						</EmptyState>
					{/snippet}
				</DataTable>
			{/if}
		</div>
	{/if}
</CourseSections>
