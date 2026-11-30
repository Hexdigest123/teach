<script lang="ts">
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { pageTitle } from '#lib/brand.ts';
	import { describeDetail, type DetailWords } from '#lib/audit-detail.ts';
	import DataTable from '#lib/components/DataTable.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Link from '#lib/components/Link.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import type { DataColumn, DataFilter } from '#lib/components/types.ts';
	import { formatMoment } from '#lib/format.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Entry = PageProps['data']['entries'][number];

	const locale = getLocale();
	const path = resolve('/admin/audit');
	const loading = $derived(navigating.to?.route.id === page.route.id);

	// An action in the address bar that the log does not hold yet stays selectable.
	const actions = $derived(
		data.table.filters.action === '' || data.actions.includes(data.table.filters.action)
			? data.actions
			: [data.table.filters.action, ...data.actions]
	);
	const filters = $derived<DataFilter[]>([
		{
			id: 'action',
			label: m.admin_audit_filter_action(),
			options: [
				{ value: '', label: m.admin_audit_filter_action_all() },
				...actions.map((action) => ({ value: action, label: action }))
			]
		},
		{ id: 'actor', kind: 'text', label: m.admin_audit_filter_actor() },
		{ id: 'from', kind: 'date', label: m.admin_audit_filter_from() },
		{ id: 'to', kind: 'date', label: m.admin_audit_filter_to() }
	]);

	// Time, person and action are the row. The person goes into the details on a narrow screen.
	const columns = $derived<DataColumn<Entry>[]>([
		{ id: 'time', header: m.admin_audit_col_time(), sortable: true, firstDirection: 'desc' },
		{ id: 'actor', header: m.admin_audit_col_actor(), sortable: true, collapse: true },
		{ id: 'action', header: m.admin_audit_col_action(), sortable: true, nowrap: true }
	]);

	const keyLabels: Record<string, () => string> = {
		role: () => m.admin_audit_key_role(),
		expires_at: () => m.admin_audit_key_expires_at(),
		user_id: () => m.admin_audit_key_user_id(),
		named: () => m.admin_audit_key_named(),
		fields: () => m.admin_audit_key_fields(),
		device_type: () => m.admin_audit_key_device_type(),
		method: () => m.admin_audit_key_method(),
		via: () => m.admin_audit_key_via(),
		reason: () => m.admin_audit_key_reason(),
		kind: () => m.admin_audit_key_kind(),
		limiter: () => m.admin_audit_key_limiter(),
		window_seconds: () => m.admin_audit_key_window_seconds(),
		max: () => m.admin_audit_key_max(),
		remaining: () => m.admin_audit_key_remaining(),
		last: () => m.admin_audit_key_last(),
		step_up: () => m.admin_audit_key_step_up(),
		scope: () => m.admin_audit_key_scope(),
		sessions: () => m.admin_audit_key_sessions(),
		people_done: () => m.admin_audit_key_people_done(),
		from: () => m.admin_audit_key_from(),
		to: () => m.admin_audit_key_to(),
		live_sessions: () => m.admin_audit_key_live_sessions(),
		verified: () => m.admin_audit_key_verified(),
		delivery: () => m.admin_audit_key_delivery(),
		complete: () => m.admin_audit_key_complete()
	};
	const roleWords: Record<string, () => string> = {
		admin: () => m.admin_role_admin(),
		member: () => m.admin_role_member()
	};
	const words = $derived<DetailWords>({
		label: (key: string) => keyLabels[key]?.(),
		word: (key: string, value: string) =>
			['role', 'from', 'to'].includes(key) ? roleWords[value]?.() : undefined,
		yes: m.admin_audit_yes(),
		no: m.admin_audit_no(),
		hidden: m.admin_audit_hidden(),
		locale,
		timeZone: data.timeZone
	});

	const moment = (entry: Entry) => formatMoment(entry.at, locale, data.timeZone, 'second');
</script>

<svelte:head>
	<title>{pageTitle(m.admin_audit_title())}</title>
</svelte:head>

<PageHeader size="heading" title={m.admin_audit_title()} />

<div class="mt-4">
	<DataTable
		caption={m.admin_audit_caption()}
		{path}
		table={data.table}
		{columns}
		rows={data.entries}
		rowKey={(entry: Entry) => entry.id}
		searchLabel={m.admin_audit_search()}
		{filters}
		{loading}
		error={data.failed}
		verticalAlign="top"
		expandLabel={(entry: Entry) =>
			m.admin_audit_details_for({ action: entry.action, time: moment(entry) })}
	>
		{#snippet cell(entry: Entry, column: DataColumn<Entry>)}
			{#if column.id === 'time'}
				<time datetime={entry.at} class="tabular-nums">{moment(entry)}</time>
			{:else if column.id === 'actor'}
				<span class="[overflow-wrap:anywhere]">
					{entry.actor === null
						? m.admin_audit_actor_system()
						: (entry.actor.name ?? entry.actor.email)}
				</span>
			{:else}
				<span class="font-mono font-medium">{entry.action}</span>
			{/if}
		{/snippet}
		{#snippet expanded(entry: Entry)}
			{@const rows = describeDetail(entry.detail, words)}
			<dl class="grid [grid-template-columns:max-content_minmax(0,1fr)] gap-x-6 gap-y-1">
				{#if entry.actor?.name}
					<dt class="text-ink-muted">{m.admin_audit_col_actor()}</dt>
					<dd class="[overflow-wrap:anywhere]">{entry.actor.name}, {entry.actor.email}</dd>
				{/if}
				{#if entry.entityType !== null || entry.entityId !== null}
					<dt class="text-ink-muted">{m.admin_audit_col_entity()}</dt>
					<dd class="[overflow-wrap:anywhere]">
						{entry.entityType ?? ''}
						{#if entry.entityId !== null}
							<span class="font-mono text-ink-muted">{entry.entityId}</span>
						{/if}
					</dd>
				{/if}
				{#each rows as row, index (index)}
					<dt class="text-ink-muted">{row.label}</dt>
					<dd class="[overflow-wrap:anywhere]">{row.value}</dd>
				{/each}
			</dl>
		{/snippet}
		{#snippet empty()}
			<EmptyState
				icon="audit"
				headingLevel={3}
				compact
				title={m.admin_audit_empty_title()}
				text={m.admin_audit_empty_text()}
			>
				{#snippet action()}
					<Link href={resolve('/admin/invitations')}>{m.admin_audit_empty_action()}</Link>
				{/snippet}
			</EmptyState>
		{/snippet}
	</DataTable>
</div>
