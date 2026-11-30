<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import DataTable from '#lib/components/DataTable.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Input from '#lib/components/Input.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import type { DataColumn, DataFilter, Notice } from '#lib/components/types.ts';
	import { formatCost } from '#lib/format-money.ts';
	import { formatMoment } from '#lib/format.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { Problem } from '#lib/server/admin/llm-shared.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Job = PageProps['data']['jobs'][number];

	const hydrated = useHydrated();
	const locale = getLocale();
	const path = resolve('/admin/jobs');
	const loading = $derived(navigating.to?.route.id === page.route.id);

	const statusLabel = {
		queued: () => m.admin_jobs_status_queued(),
		running: () => m.admin_jobs_status_running(),
		failed: () => m.admin_jobs_status_failed(),
		succeeded: () => m.admin_jobs_status_succeeded()
	};
	const statuses = Object.keys(statusLabel) as (keyof typeof statusLabel)[];
	const tone = {
		queued: 'neutral',
		running: 'accent',
		failed: 'incorrect',
		succeeded: 'correct'
	} as const;
	const icon = {
		queued: undefined,
		running: 'loading',
		failed: 'error',
		succeeded: 'check'
	} as const;

	const filters = $derived<DataFilter[]>([
		{
			id: 'status',
			label: m.admin_jobs_col_status(),
			options: [
				{ value: '', label: m.admin_filter_all() },
				...statuses.map((status) => ({ value: status, label: statusLabel[status]() }))
			]
		},
		{
			id: 'kind',
			label: m.admin_jobs_col_kind(),
			options: [
				{ value: '', label: m.admin_filter_all() },
				...data.kinds.map((kind) => ({ value: kind, label: kind }))
			]
		}
	]);

	const columns = $derived<DataColumn<Job>[]>([
		{
			id: 'kind',
			header: m.admin_jobs_col_kind(),
			rowHeader: true,
			sortable: true,
			minWidth: '12rem'
		},
		{ id: 'status', header: m.admin_jobs_col_status(), sortable: true },
		{ id: 'entity', header: m.admin_jobs_col_entity(), collapse: true },
		{
			id: 'attemptCount',
			header: m.admin_jobs_col_attempts(),
			sortable: true,
			firstDirection: 'desc',
			align: 'end',
			collapse: true
		},
		{ id: 'error', header: m.admin_jobs_col_error(), collapse: true, minWidth: '14rem' },
		{
			id: 'createdAt',
			header: m.admin_jobs_col_created(),
			sortable: true,
			firstDirection: 'desc',
			collapse: true
		},
		{
			id: 'finishedAt',
			header: m.admin_jobs_col_finished(),
			sortable: true,
			firstDirection: 'desc',
			collapse: true
		},
		{ id: 'actions', header: m.admin_col_actions(), headerHidden: true }
	]);

	const problemText: Partial<Record<Problem, () => string>> = {
		not_failed: () => m.admin_jobs_problem_not_failed(),
		not_found: () => m.admin_jobs_problem_not_found(),
		invalid_form: () => m.admin_jobs_problem_failed()
	};

	let notice = $state<Notice | null>(null);
	let retrying = $state<string | null>(null);

	const submit: SubmitFunction = ({ formData }) => {
		const id = formData.get('id');
		retrying = typeof id === 'string' ? id : null;
		return async ({ result, update }) => {
			retrying = null;
			await update({ reset: false });
			if (result.type === 'success' && result.data?.done === true) {
				notice = {
					tone: 'success',
					text: m.admin_jobs_done_retry({ kind: String(result.data.kind ?? '') })
				};
			} else if (result.type === 'failure') {
				const problem = result.data?.problem as Problem | undefined;
				notice = {
					tone: 'error',
					text: (problem && problemText[problem]?.()) ?? m.admin_jobs_problem_failed()
				};
			} else {
				notice = { tone: 'error', text: m.admin_jobs_problem_failed() };
			}
		};
	};

	const moment = (value: string) => formatMoment(value, locale, data.timeZone);
</script>

<svelte:head>
	<title>{pageTitle(m.admin_jobs_title())}</title>
</svelte:head>

<PageHeader size="heading" title={m.admin_jobs_title()} />

<Notices {notice} reveal class="mt-4" />

<ul class="mt-4 flex flex-wrap gap-2" aria-label={m.admin_jobs_counts()}>
	{#each statuses as status (status)}
		<li>
			<Chip tone={data.counts[status] > 0 ? tone[status] : 'neutral'} icon={icon[status]}>
				{statusLabel[status]()}: {data.counts[status]}
			</Chip>
		</li>
	{/each}
</ul>

<section class="mt-6">
	<DataTable
		caption={m.admin_jobs_caption()}
		{path}
		table={data.table}
		{columns}
		rows={data.jobs}
		rowKey={(row: Job) => row.id}
		searchLabel={m.admin_jobs_search()}
		{filters}
		{loading}
		error={data.failed}
		expandLabel={(row: Job) => m.admin_jobs_details_for({ kind: row.kind })}
	>
		{#snippet cell(row: Job, column: DataColumn<Job>)}
			{#if column.id === 'kind'}
				<span class="[overflow-wrap:anywhere]">{row.kind}</span>
			{:else if column.id === 'status'}
				<Chip tone={tone[row.status]} icon={icon[row.status]}>{statusLabel[row.status]()}</Chip>
			{:else if column.id === 'entity'}
				<span class="[overflow-wrap:anywhere]">{row.entityType}</span>
				<span class="block [overflow-wrap:anywhere] text-ink-muted">{row.entityId}</span>
			{:else if column.id === 'attemptCount'}
				<span class="tabular-nums">{row.attempts}</span>
			{:else if column.id === 'error'}
				{#if row.error}
					<span class="[overflow-wrap:anywhere]">{row.error}</span>
				{:else}
					<span aria-hidden="true">–</span>
				{/if}
			{:else if column.id === 'createdAt'}
				<time datetime={row.createdAt}>{moment(row.createdAt)}</time>
				{#if row.costMicroUsd > 0}
					<span class="block text-ink-muted tabular-nums">
						{formatCost(row.costMicroUsd, locale)}
					</span>
				{/if}
			{:else if column.id === 'finishedAt'}
				{#if row.finishedAt}
					<time datetime={row.finishedAt}>{moment(row.finishedAt)}</time>
				{:else}
					<span aria-hidden="true">–</span>
				{/if}
			{:else if row.status === 'failed'}
				<form method="POST" action="?/retry" use:enhance={submit}>
					<Input type="hidden" name="id" value={row.id} />
					<Button
						type="submit"
						variant="secondary"
						size="dense"
						loading={retrying === row.id}
						disabled={!hydrated.current}
						aria-label={m.admin_jobs_retry_for({ kind: row.kind })}
					>
						{m.admin_jobs_retry()}
					</Button>
				</form>
			{/if}
		{/snippet}
		{#snippet empty()}
			<EmptyState icon="empty" headingLevel={3} compact title={m.admin_jobs_empty_title()} />
		{/snippet}
	</DataTable>
</section>
