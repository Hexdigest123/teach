<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Alert from '#lib/components/Alert.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Checkbox from '#lib/components/Checkbox.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import Table from '#lib/components/Table.svelte';
	import type { TableColumn } from '#lib/components/types.ts';
	import type { MockExamEntry } from '#lib/mock/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const columns = $derived([
		{ id: 'title', header: m.mock_col_title(), rowHeader: true },
		{ id: 'duration', header: m.mock_col_duration(), nowrap: true },
		{ id: 'points', header: m.mock_col_points(), align: 'end' as const, nowrap: true },
		{ id: 'state', header: m.mock_col_state() },
		{ id: 'open', header: m.mock_open(), headerHidden: true, align: 'end' as const }
	]);

	const stateText = (exam: MockExamEntry): string => {
		if (exam.status === 'draft') return m.mock_state_draft();
		if (exam.status === 'retired') return m.mock_state_retired();
		switch (exam.sitting) {
			case 'open':
				return m.mock_state_open();
			case 'grading':
				return m.mock_state_grading();
			case 'graded':
				return m.mock_state_graded({ percent: exam.percent ?? 0 });
			default:
				return m.mock_state_none();
		}
	};

	let chosen = $state<Record<string, boolean>>({});
	let creating = $state(false);

	function choose(id: string, event: Event) {
		chosen[id] = (event.currentTarget as HTMLInputElement).checked;
	}
</script>

<svelte:head>
	<title>{pageTitle(m.mock_page_title({ course: data.course.title }))}</title>
</svelte:head>

<PageHeader level={2} size="heading" title={m.mock_heading()} />

<div class="mt-6 grid gap-8">
	<section aria-label={m.mock_list_caption()}>
		{#if data.exams.length === 0}
			<EmptyState
				title={m.mock_empty_title()}
				text={data.canManage ? m.mock_empty_manager() : m.mock_empty_learner()}
			/>
		{:else}
			<Table
				caption={m.mock_list_caption()}
				{columns}
				rows={data.exams}
				rowKey={(exam: MockExamEntry) => exam.id}
			>
				{#snippet cell(exam: MockExamEntry, column: TableColumn)}
					{#if column.id === 'title'}
						{exam.title}
					{:else if column.id === 'duration'}
						{m.mock_minutes({ count: exam.durationMinutes })}
					{:else if column.id === 'points'}
						{exam.totalPoints}
					{:else if column.id === 'state'}
						<Chip>{stateText(exam)}</Chip>
					{:else}
						<Button
							href={resolve('/courses/[id]/mock/[examId]', { id: data.course.id, examId: exam.id })}
							variant="secondary"
						>
							{m.mock_open()}
						</Button>
					{/if}
				{/snippet}
			</Table>
		{/if}
	</section>

	<section aria-labelledby="calibration-heading" class="grid gap-3">
		<h2 id="calibration-heading" class="text-heading">{m.mock_calibration_heading()}</h2>
		{#if form?.form === 'calibrate' && form.problem}
			<Alert tone="error">{m.mock_calibration_failed()}</Alert>
		{/if}
		<div class="flex flex-wrap gap-3">
			{#if data.calibrationTasks > 0}
				<form method="POST" action="?/calibrate" use:enhance>
					<Button type="submit" icon="today">{m.mock_calibration_start()}</Button>
				</form>
			{/if}
			{#if data.canManage}
				<Button
					href={resolve('/courses/[id]/mock/calibration', { id: data.course.id })}
					variant="secondary"
				>
					{m.mock_calibration_report()}
				</Button>
			{/if}
		</div>
	</section>

	{#if data.canManage}
		<section aria-labelledby="create-heading" class="grid gap-3">
			<h2 id="create-heading" class="text-heading">{m.mock_create_heading()}</h2>
			{#if form?.form === 'create' && form.problem}
				<Alert tone="error">{m.mock_problem_invalid()}</Alert>
			{/if}
			{#if data.candidates.length === 0}
				<EmptyState title={m.mock_create_no_tasks()} />
			{:else}
				<form
					method="POST"
					action="?/create"
					class="grid gap-4"
					use:enhance={() => {
						creating = true;
						return async ({ update }) => {
							await update({ reset: false });
							creating = false;
						};
					}}
				>
					<div class="grid gap-4 sm:grid-cols-2">
						<Field label={m.mock_create_title()}>
							<Input name="title" required maxlength={200} />
						</Field>
						<Field label={m.mock_create_duration()}>
							<Input name="duration" type="number" min="1" max="600" value={90} required />
						</Field>
					</div>
					<fieldset class="grid gap-2">
						<legend class="mb-2 text-heading">{m.mock_create_tasks()}</legend>
						{#each data.candidates as candidate (candidate.id)}
							<Card>
								<div class="flex flex-wrap items-center justify-between gap-3">
									<Checkbox
										name="item"
										value={candidate.id}
										label={candidate.label}
										checked={chosen[candidate.id] ?? false}
										onchange={(event: Event) => choose(candidate.id, event)}
									/>
									{#if chosen[candidate.id]}
										<div class="w-32">
											<Field label={m.mock_create_points()}>
												<Input
													name="points-{candidate.id}"
													type="number"
													min="0.25"
													step="0.25"
													value={1}
													required
												/>
											</Field>
										</div>
									{/if}
								</div>
							</Card>
						{/each}
					</fieldset>
					<div>
						<Button type="submit" loading={creating} icon="plus">{m.mock_create_submit()}</Button>
					</div>
				</form>
			{/if}
		</section>
	{/if}
</div>
