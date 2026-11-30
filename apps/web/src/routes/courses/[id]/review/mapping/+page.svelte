<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import Button from '#lib/components/Button.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import DataTable from '#lib/components/DataTable.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Illustration from '#lib/components/mascot/Illustration.svelte';
	import Input from '#lib/components/Input.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import Select from '#lib/components/Select.svelte';
	import type { DataColumn, DataFilter, Notice } from '#lib/components/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { TaskRow } from '#lib/server/review/mapping.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const path = $derived(resolve('/courses/[id]/review/mapping', { id: data.course.id }));
	const loading = $derived(navigating.to?.route.id === page.route.id);

	const columns = $derived<DataColumn<TaskRow>[]>([
		{
			id: 'label',
			header: m.review_col_task(),
			rowHeader: true,
			sortable: true,
			minWidth: '14rem'
		},
		{
			id: 'document',
			header: m.review_col_document(),
			sortable: true,
			collapse: true,
			minWidth: '9rem'
		},
		{ id: 'points', header: m.review_col_points(), sortable: true, collapse: true },
		{ id: 'skill', header: m.review_col_primary(), sortable: true, minWidth: '14rem' },
		{ id: 'secondary', header: m.review_col_secondary(), collapse: true }
	]);
	const filters = $derived<DataFilter[]>([
		{
			id: 'mapped',
			label: m.review_col_mapping(),
			options: [
				{ value: '', label: m.review_filter_all() },
				{ value: 'yes', label: m.review_mapped_yes() },
				{ value: 'no', label: m.review_mapped_no() }
			]
		}
	]);

	const notice = $derived.by<Notice | null>(() => {
		if (!form) return null;
		if ('problem' in form) return { tone: 'error', text: m.review_problem_invalid_form() };
		if (form.form === 'remap')
			return {
				tone: 'success',
				text: form.outcome === 'queued' ? m.review_remap_queued() : m.review_remap_nothing()
			};
		return { tone: 'success', text: m.review_done_saved() };
	});

	const options = $derived(data.choices.map((skill) => ({ value: skill.id, label: skill.name })));
</script>

<Notices {notice} reveal class="mb-4" />

<div class="mb-3 flex justify-end">
	<form method="POST" action="?/remap" use:enhance>
		<Button type="submit" variant="secondary" size="dense" icon="refresh">
			{m.review_remap()}
		</Button>
	</form>
</div>

<DataTable
	caption={m.review_mapping_caption()}
	{path}
	table={data.table}
	{columns}
	rows={data.tasks}
	rowKey={(row: TaskRow) => row.id}
	searchLabel={m.review_search_tasks()}
	{filters}
	{loading}
	verticalAlign="top"
>
	{#snippet cell(row: TaskRow, column: DataColumn<TaskRow>)}
		{#if column.id === 'label'}
			<span class="font-bold">{row.label}</span>
			<p class="mt-1 break-words text-ink-muted">{row.text}</p>
		{:else if column.id === 'document'}
			<span class="break-words">{row.document}</span>
			{#if row.exam}<Chip class="ml-1">{m.review_exam()}</Chip>{/if}
		{:else if column.id === 'points'}
			{row.points ?? '–'}
		{:else if column.id === 'skill'}
			{#if options.length === 0}
				{row.primary?.name ?? m.review_mapped_none()}
			{:else}
				<form
					method="POST"
					action="?/primary"
					use:enhance
					class="flex flex-wrap items-center gap-2"
				>
					<Input type="hidden" name="task" value={row.id} />
					<Select
						name="skill"
						size="dense"
						{options}
						value={row.primary?.id ?? null}
						aria-label={m.review_primary_for({ task: row.label })}
					/>
					<Button type="submit" variant="quiet" size="dense" icon="check">
						{m.review_primary_save()}
					</Button>
				</form>
			{/if}
		{:else}
			{row.secondary.map((skill) => skill.name).join(', ') || '–'}
		{/if}
	{/snippet}
	{#snippet empty()}
		<EmptyState icon="empty" headingLevel={3} compact title={m.review_mapping_empty()}>
			{#snippet illustration()}<Illustration kind="empty" />{/snippet}
		</EmptyState>
	{/snippet}
</DataTable>
