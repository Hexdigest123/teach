<script lang="ts">
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { pageTitle } from '#lib/brand.ts';
	import Card from '#lib/components/Card.svelte';
	import DataTable from '#lib/components/DataTable.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import Table from '#lib/components/Table.svelte';
	import type { DataColumn, DataFilter, TableColumn } from '#lib/components/types.ts';
	import { formatCost, formatCount } from '#lib/format-money.ts';
	import { formatDay } from '#lib/format.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Row = PageProps['data']['rows'][number];
	type RoleSum = PageProps['data']['roles'][number];
	type ProviderSum = PageProps['data']['providers'][number];

	const locale = getLocale();
	const path = resolve('/admin/usage');
	const loading = $derived(navigating.to?.route.id === page.route.id);

	const roleLabel: Record<string, () => string> = {
		author: () => m.admin_slots_role_author(),
		validator: () => m.admin_slots_role_validator(),
		tutor: () => m.admin_slots_role_tutor(),
		explainer: () => m.admin_slots_role_explainer(),
		grader: () => m.admin_slots_role_grader(),
		vision: () => m.admin_slots_role_vision(),
		formaliser: () => m.admin_slots_role_formaliser(),
		embed: () => m.admin_slots_role_embed()
	};

	const monthName = (value: string) =>
		new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
			new Date(`${value}-01T00:00:00Z`)
		);

	const filters = $derived<DataFilter[]>([
		{
			id: 'month',
			label: m.admin_usage_filter_month(),
			options: data.months.map((value) => ({
				value: value === data.months[0] ? '' : value,
				label: monthName(value)
			}))
		},
		{
			id: 'role',
			label: m.admin_usage_col_role(),
			options: [
				{ value: '', label: m.admin_filter_all() },
				...Object.entries(roleLabel).map(([value, label]) => ({ value, label: label() }))
			]
		}
	]);

	const columns = $derived<DataColumn<Row>[]>([
		{
			id: 'day',
			header: m.admin_usage_col_day(),
			rowHeader: true,
			sortable: true,
			firstDirection: 'desc',
			nowrap: true
		},
		{ id: 'role', header: m.admin_usage_col_role(), sortable: true },
		{ id: 'provider', header: m.admin_usage_col_provider(), sortable: true, collapse: true },
		{ id: 'model', header: m.admin_usage_col_model(), sortable: true, collapse: true },
		{
			id: 'calls',
			header: m.admin_usage_col_calls(),
			sortable: true,
			firstDirection: 'desc',
			align: 'end',
			collapse: true
		},
		{
			id: 'inputTokens',
			header: m.admin_usage_col_input(),
			sortable: true,
			firstDirection: 'desc',
			align: 'end',
			collapse: true
		},
		{
			id: 'outputTokens',
			header: m.admin_usage_col_output(),
			sortable: true,
			firstDirection: 'desc',
			align: 'end',
			collapse: true
		},
		{
			id: 'costMicroUsd',
			header: m.admin_usage_col_cost(),
			sortable: true,
			firstDirection: 'desc',
			align: 'end',
			nowrap: true
		}
	]);

	const sumColumns = $derived<TableColumn[]>([
		{ id: 'name', header: m.admin_usage_col_name(), rowHeader: true },
		{ id: 'calls', header: m.admin_usage_col_calls(), align: 'end' },
		{ id: 'input', header: m.admin_usage_col_input(), align: 'end', collapse: true },
		{ id: 'output', header: m.admin_usage_col_output(), align: 'end', collapse: true },
		{ id: 'cost', header: m.admin_usage_col_cost(), align: 'end', nowrap: true }
	]);
</script>

<svelte:head>
	<title>{pageTitle(m.admin_usage_title())}</title>
</svelte:head>

<PageHeader size="heading" title={m.admin_usage_title()} />

<dl class="mt-4 grid gap-3 sm:grid-cols-3">
	<Card>
		<dt class="text-ink-muted">{m.admin_usage_total_cost({ month: monthName(data.month) })}</dt>
		<dd class="text-heading tabular-nums">{formatCost(data.total.costMicroUsd, locale)}</dd>
	</Card>
	<Card>
		<dt class="text-ink-muted">{m.admin_usage_total_calls()}</dt>
		<dd class="text-heading tabular-nums">{formatCount(data.total.calls, locale)}</dd>
		{#if data.total.failedCalls > 0}
			<dd class="text-ink-muted tabular-nums">
				{m.admin_usage_failed({ count: formatCount(data.total.failedCalls, locale) })}
			</dd>
		{/if}
	</Card>
	<Card>
		<dt class="text-ink-muted">{m.admin_usage_total_tokens()}</dt>
		<dd class="text-heading tabular-nums">
			{formatCount(data.total.inputTokens + data.total.outputTokens, locale)}
		</dd>
	</Card>
</dl>

<div class="mt-8 grid gap-8 lg:grid-cols-2">
	<section aria-labelledby="by-slot-heading">
		<h2 id="by-slot-heading" class="text-heading">{m.admin_usage_by_slot()}</h2>
		<div class="mt-3">
			<Table
				caption={m.admin_usage_by_slot()}
				columns={sumColumns}
				rows={data.roles}
				rowKey={(row: RoleSum) => row.role}
				density="dense"
				minWidth="26rem"
			>
				{#snippet cell(row: RoleSum, column: TableColumn)}
					{#if column.id === 'name'}
						{roleLabel[row.role]?.() ?? row.role}
					{:else if column.id === 'calls'}
						<span class="tabular-nums">{formatCount(row.calls, locale)}</span>
					{:else if column.id === 'input'}
						<span class="tabular-nums">{formatCount(row.inputTokens, locale)}</span>
					{:else if column.id === 'output'}
						<span class="tabular-nums">{formatCount(row.outputTokens, locale)}</span>
					{:else}
						<span class="tabular-nums">{formatCost(row.costMicroUsd, locale)}</span>
					{/if}
				{/snippet}
				{#snippet empty()}
					<EmptyState icon="empty" headingLevel={3} compact title={m.admin_usage_empty_title()} />
				{/snippet}
			</Table>
		</div>
	</section>

	<section aria-labelledby="by-provider-heading">
		<h2 id="by-provider-heading" class="text-heading">{m.admin_usage_by_provider()}</h2>
		<div class="mt-3">
			<Table
				caption={m.admin_usage_by_provider()}
				columns={sumColumns}
				rows={data.providers}
				rowKey={(row: ProviderSum) => row.id ?? 'none'}
				density="dense"
				minWidth="26rem"
			>
				{#snippet cell(row: ProviderSum, column: TableColumn)}
					{#if column.id === 'name'}
						{row.label ?? m.admin_usage_provider_gone()}
					{:else if column.id === 'calls'}
						<span class="tabular-nums">{formatCount(row.calls, locale)}</span>
					{:else if column.id === 'input'}
						<span class="tabular-nums">{formatCount(row.inputTokens, locale)}</span>
					{:else if column.id === 'output'}
						<span class="tabular-nums">{formatCount(row.outputTokens, locale)}</span>
					{:else}
						<span class="tabular-nums">{formatCost(row.costMicroUsd, locale)}</span>
					{/if}
				{/snippet}
				{#snippet empty()}
					<EmptyState icon="empty" headingLevel={3} compact title={m.admin_usage_empty_title()} />
				{/snippet}
			</Table>
		</div>
	</section>
</div>

<section class="mt-8" aria-labelledby="by-day-heading">
	<h2 id="by-day-heading" class="text-heading">{m.admin_usage_by_day()}</h2>
	<div class="mt-3">
		<DataTable
			caption={m.admin_usage_by_day()}
			{path}
			table={data.table}
			{columns}
			rows={data.rows}
			rowKey={(row: Row) => row.key}
			searchLabel={m.admin_usage_search()}
			{filters}
			{loading}
			error={data.failed}
			expandLabel={(row: Row) => m.admin_usage_details_for({ day: row.day })}
		>
			{#snippet cell(row: Row, column: DataColumn<Row>)}
				{#if column.id === 'day'}
					<time datetime={row.day}>{formatDay(`${row.day}T12:00:00Z`, locale, 'UTC')}</time>
				{:else if column.id === 'role'}
					{roleLabel[row.role]?.() ?? row.role}
				{:else if column.id === 'provider'}
					{row.providerLabel ?? m.admin_usage_provider_gone()}
				{:else if column.id === 'model'}
					<span class="[overflow-wrap:anywhere]">{row.model}</span>
				{:else if column.id === 'calls'}
					<span class="tabular-nums">{formatCount(row.calls, locale)}</span>
				{:else if column.id === 'inputTokens'}
					<span class="tabular-nums">{formatCount(row.inputTokens, locale)}</span>
				{:else if column.id === 'outputTokens'}
					<span class="tabular-nums">{formatCount(row.outputTokens, locale)}</span>
				{:else}
					<span class="tabular-nums">{formatCost(row.costMicroUsd, locale)}</span>
				{/if}
			{/snippet}
			{#snippet empty()}
				<EmptyState icon="empty" headingLevel={3} compact title={m.admin_usage_empty_title()} />
			{/snippet}
		</DataTable>
	</div>
</section>
