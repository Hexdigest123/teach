<script lang="ts">
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Link from '#lib/components/Link.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import Pagination from '#lib/components/Pagination.svelte';
	import Select from '#lib/components/Select.svelte';
	import Table from '#lib/components/Table.svelte';
	import type { TableColumn } from '#lib/components/types.ts';
	import { formatMoment } from '#lib/format.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Entry = PageProps['data']['entries'][number];

	const locale = getLocale();

	const filters = $derived(data.filters);
	const filtered = $derived(
		filters.action !== '' || filters.actor !== '' || filters.from !== '' || filters.to !== ''
	);
	// An action in the address bar that the log does not hold yet stays selectable.
	const actions = $derived(
		filters.action === '' || data.actions.includes(filters.action)
			? data.actions
			: [filters.action, ...data.actions]
	);
	const actionOptions = $derived([
		{ value: '', label: m.admin_audit_filter_action_all() },
		...actions.map((action) => ({ value: action, label: action }))
	]);

	const columns: TableColumn[] = $derived([
		{ id: 'time', header: m.admin_audit_col_time(), nowrap: true },
		{ id: 'actor', header: m.admin_audit_col_actor() },
		{ id: 'action', header: m.admin_audit_col_action(), nowrap: true },
		{ id: 'entity', header: m.admin_audit_col_entity() },
		{ id: 'detail', header: m.admin_audit_col_detail() }
	]);

	/** The query of a page of the table: the filters, and the page when it is not the first. */
	function pageQuery(cursor: string | null): string {
		const params = new SvelteURLSearchParams();
		if (filters.action !== '') params.set('action', filters.action);
		if (filters.actor !== '') params.set('actor', filters.actor);
		if (filters.from !== '') params.set('from', filters.from);
		if (filters.to !== '') params.set('to', filters.to);
		if (cursor !== null) params.set('cursor', cursor);
		const query = params.toString();
		return query === '' ? '' : `?${query}`;
	}
</script>

<svelte:head>
	<title>{pageTitle(m.admin_audit_title())}</title>
</svelte:head>

<PageHeader
	size="heading"
	title={m.admin_audit_title()}
	text={m.admin_audit_intro({ timeZone: data.timeZone })}
/>

<!-- The log is only read: a form that asks, and nothing that sends. -->
<form
	method="GET"
	role="search"
	aria-label={m.admin_audit_filter_heading()}
	class="mt-4 flex flex-wrap items-end gap-3"
>
	<Field label={m.admin_audit_filter_action()} class="w-48">
		<Select name="action" size="dense" options={actionOptions} value={filters.action} />
	</Field>
	<Field label={m.admin_audit_filter_actor()} class="min-w-52 flex-1">
		<Input name="actor" type="search" size="dense" value={filters.actor} maxlength={254} />
	</Field>
	<Field label={m.admin_audit_filter_from()} class="w-40">
		<Input name="from" type="date" size="dense" value={filters.from} />
	</Field>
	<Field label={m.admin_audit_filter_to()} class="w-40">
		<Input name="to" type="date" size="dense" value={filters.to} />
	</Field>
	<Button type="submit" variant="secondary" size="dense">{m.admin_filter_apply()}</Button>
	{#if filtered}
		<Link href={resolve('/admin/audit')} class="px-2">{m.admin_filter_reset()}</Link>
	{/if}
</form>

<div class="mt-4">
	<Table
		caption={m.admin_audit_caption()}
		{columns}
		rows={data.entries}
		rowKey={(entry: Entry) => entry.id}
		density="dense"
		verticalAlign="top"
		minWidth="56rem"
		scrollHint={m.ui_table_scroll_hint()}
	>
		{#snippet cell(entry: Entry, column: TableColumn)}
			{#if column.id === 'time'}
				<time datetime={entry.at} class="tabular-nums">
					{formatMoment(entry.at, locale, data.timeZone, 'second')}
				</time>
			{:else if column.id === 'actor'}
				<div class="[overflow-wrap:anywhere]">
					{#if entry.actor === null}
						{m.admin_audit_actor_system()}
					{:else if entry.actor.name !== null}
						<span class="font-medium">{entry.actor.name}</span>
						<span class="block text-ink-muted">{entry.actor.email}</span>
					{:else}
						<span class="font-medium">{entry.actor.email}</span>
					{/if}
				</div>
			{:else if column.id === 'action'}
				<span class="font-mono font-medium">{entry.action}</span>
			{:else if column.id === 'entity'}
				<div class="[overflow-wrap:anywhere]">
					{#if entry.entityType === null && entry.entityId === null}
						<span aria-hidden="true">–</span>
					{:else}
						<span class="font-medium">{entry.entityType ?? ''}</span>
						{#if entry.entityId !== null}
							<span class="block font-mono text-ink-muted">{entry.entityId}</span>
						{/if}
					{/if}
				</div>
			{:else if entry.detail.length === 0}
				<span aria-hidden="true">–</span>
			{:else}
				<ul class="grid gap-0.5">
					{#each entry.detail as line (line.key)}
						<li class="[overflow-wrap:anywhere]">
							<span class="font-mono text-ink-muted">{line.key}</span>
							{line.value}
						</li>
					{/each}
				</ul>
			{/if}
		{/snippet}
		{#snippet empty()}
			{#if filtered}
				<EmptyState
					icon="audit"
					title={m.admin_empty_filtered_title()}
					text={m.admin_audit_empty_filtered_text()}
				>
					{#snippet action()}
						<Link href={resolve('/admin/audit')}>{m.admin_empty_filtered_action()}</Link>
					{/snippet}
				</EmptyState>
			{:else}
				<EmptyState
					icon="audit"
					title={m.admin_audit_empty_title()}
					text={m.admin_audit_empty_text()}
				>
					{#snippet action()}
						<Link href={resolve('/admin/invitations')}>{m.admin_audit_empty_action()}</Link>
					{/snippet}
				</EmptyState>
			{/if}
		{/snippet}
	</Table>
</div>

<div class="mt-3">
	<Pagination
		label={m.admin_audit_caption()}
		labels={{
			first: m.admin_page_first(),
			previous: m.ui_page_previous(),
			next: m.admin_page_next()
		}}
		first={data.hasPrevious ? `${resolve('/admin/audit')}${pageQuery(null)}` : null}
		next={data.nextCursor !== null
			? `${resolve('/admin/audit')}${pageQuery(data.nextCursor)}`
			: null}
	/>
</div>
