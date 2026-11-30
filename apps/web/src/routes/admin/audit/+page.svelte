<script lang="ts">
	import { resolve } from '$app/paths';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import { formatMoment } from '#lib/format.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const locale = getLocale();
	const field =
		'min-h-10 w-full rounded-control border-2 border-line-strong bg-surface-raised px-3 text-ink';
	const link = 'inline-flex min-h-8 items-center font-bold text-accent-text underline';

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
	<title>{m.admin_audit_title()} · teach</title>
</svelte:head>

<h1 class="text-heading">{m.admin_audit_title()}</h1>
<p class="mt-2 max-w-prose text-ink-muted">
	{m.admin_audit_intro({ timeZone: data.timeZone })}
</p>

<!-- The log is only read: a form that asks, and nothing that sends. -->
<form
	method="GET"
	role="search"
	aria-label={m.admin_audit_filter_heading()}
	class="mt-4 flex flex-wrap items-end gap-3"
>
	<label class="grid min-w-44 gap-1 font-medium">
		{m.admin_audit_filter_action()}
		<select name="action" value={filters.action} class={field}>
			<option value="">{m.admin_audit_filter_action_all()}</option>
			{#each actions as action (action)}
				<option value={action}>{action}</option>
			{/each}
		</select>
	</label>
	<label class="grid min-w-52 flex-1 gap-1 font-medium">
		{m.admin_audit_filter_actor()}
		<input name="actor" type="search" value={filters.actor} maxlength="254" class={field} />
	</label>
	<label class="grid gap-1 font-medium">
		{m.admin_audit_filter_from()}
		<input name="from" type="date" value={filters.from} class={field} />
	</label>
	<label class="grid gap-1 font-medium">
		{m.admin_audit_filter_to()}
		<input name="to" type="date" value={filters.to} class={field} />
	</label>
	<Button type="submit" variant="secondary" size="dense">{m.admin_filter_apply()}</Button>
	{#if filtered}
		<a href={resolve('/admin/audit')} class="{link} px-2">{m.admin_filter_reset()}</a>
	{/if}
</form>

{#if data.entries.length === 0}
	<div class="mt-4">
		<Card>
			<div class="flex flex-col items-center gap-2 py-6 text-center">
				<svg
					aria-hidden="true"
					viewBox="0 0 48 48"
					class="size-14 text-accent-text"
					fill="none"
					stroke="currentColor"
					stroke-width="2.5"
					stroke-linecap="round"
					stroke-linejoin="round"
				>
					<rect x="9" y="6" width="30" height="36" rx="6" />
					<path d="M16 16h16M16 24h16M16 32h9" />
				</svg>
				{#if filtered}
					<h2 class="text-heading">{m.admin_empty_filtered_title()}</h2>
					<p class="max-w-prose text-ink-muted">{m.admin_audit_empty_filtered_text()}</p>
					<a href={resolve('/admin/audit')} class="{link} mt-2">
						{m.admin_empty_filtered_action()}
					</a>
				{:else}
					<h2 class="text-heading">{m.admin_audit_empty_title()}</h2>
					<p class="max-w-prose text-ink-muted">{m.admin_audit_empty_text()}</p>
					<a href={resolve('/admin/invitations')} class="{link} mt-2">
						{m.admin_audit_empty_action()}
					</a>
				{/if}
			</div>
		</Card>
	</div>
{:else}
	<!-- A table that scrolls is reached with the keyboard through its container. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div
		role="region"
		aria-label={m.admin_audit_caption()}
		tabindex="0"
		class="mt-4 overflow-x-auto rounded-card border-2 border-line bg-surface-raised"
	>
		<table class="w-full min-w-[56rem] border-collapse text-left text-caption">
			<caption class="sr-only">{m.admin_audit_caption()}</caption>
			<thead class="bg-surface-sunken">
				<tr>
					{#each [m.admin_audit_col_time(), m.admin_audit_col_actor(), m.admin_audit_col_action(), m.admin_audit_col_entity(), m.admin_audit_col_detail()] as heading (heading)}
						<th scope="col" class="px-3 py-2 font-bold whitespace-nowrap">{heading}</th>
					{/each}
				</tr>
			</thead>
			<tbody>
				{#each data.entries as entry (entry.id)}
					<tr class="border-t-2 border-line align-top">
						<td class="px-3 py-2 whitespace-nowrap tabular-nums">
							<time datetime={entry.at}>
								{formatMoment(entry.at, locale, data.timeZone, 'second')}
							</time>
						</td>
						<td class="px-3 py-2 [overflow-wrap:anywhere]">
							{#if entry.actor === null}
								{m.admin_audit_actor_system()}
							{:else if entry.actor.name !== null}
								<span class="font-medium">{entry.actor.name}</span>
								<span class="block text-ink-muted">{entry.actor.email}</span>
							{:else}
								<span class="font-medium">{entry.actor.email}</span>
							{/if}
						</td>
						<td class="px-3 py-2 font-mono font-medium whitespace-nowrap">{entry.action}</td>
						<td class="px-3 py-2 [overflow-wrap:anywhere]">
							{#if entry.entityType === null && entry.entityId === null}
								<span aria-hidden="true">–</span>
							{:else}
								<span class="font-medium">{entry.entityType ?? ''}</span>
								{#if entry.entityId !== null}
									<span class="block font-mono text-ink-muted">{entry.entityId}</span>
								{/if}
							{/if}
						</td>
						<td class="px-3 py-2">
							{#if entry.detail.length === 0}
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
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>

	{#if data.hasPrevious || data.nextCursor !== null}
		<!-- eslint-disable svelte/no-navigation-without-resolve -- resolve() takes no query: the path is resolved and the query appended -->
		<nav aria-label={m.admin_audit_caption()} class="mt-3 flex flex-wrap gap-4">
			{#if data.hasPrevious}
				<a href={`${resolve('/admin/audit')}${pageQuery(null)}`} class={link}>
					{m.admin_page_first()}
				</a>
			{/if}
			{#if data.nextCursor !== null}
				<a href={`${resolve('/admin/audit')}${pageQuery(data.nextCursor)}`} rel="next" class={link}>
					{m.admin_page_next()}
				</a>
			{/if}
		</nav>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	{/if}
{/if}
