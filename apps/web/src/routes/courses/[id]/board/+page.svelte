<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Link from '#lib/components/Link.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import Table from '#lib/components/Table.svelte';
	import type { Notice, TableColumn } from '#lib/components/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const locale = getLocale();
	const columns: TableColumn[] = [
		{ id: 'rank', header: m.board_col_rank(), nowrap: true },
		{ id: 'name', header: m.board_col_name(), rowHeader: true },
		{ id: 'xp', header: m.board_col_xp(), align: 'end', nowrap: true }
	];

	type Row = { rank: number; name: string; weeklyXp: number; you: boolean };

	const notice = $derived<Notice | null>(
		form === null || form === undefined
			? null
			: 'problem' in form
				? { tone: 'error', text: m.board_problem() }
				: form.done === 'joined'
					? { tone: 'success', text: m.board_joined() }
					: { tone: 'info', text: m.board_left() }
	);

	const weekText = $derived(
		data.state === 'joined'
			? new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(
					new Date(`${data.board.week}T00:00:00Z`)
				)
			: ''
	);
</script>

<svelte:head>
	<title>{pageTitle(`${m.board_title()} · ${data.course.title}`)}</title>
</svelte:head>

<Link href={resolve('/courses/[id]', { id: data.course.id })} variant="standalone">
	{m.sharing_back()}
</Link>
<PageHeader title={m.board_title()} class="mt-2" />
<Notices {notice} reveal class="mt-4" />

{#snippet cell(row: Row, column: TableColumn)}
	{#if column.id === 'rank'}
		{row.rank}
	{:else if column.id === 'name'}
		<span class="[overflow-wrap:anywhere] {row.you ? 'font-bold' : ''}">{row.name}</span>
		{#if row.you}<Chip>{m.board_you()}</Chip>{/if}
	{:else if column.id === 'xp'}
		{row.weeklyXp}
	{/if}
{/snippet}

<div class="mt-6 grid gap-6">
	{#if data.state === 'alone'}
		<EmptyState
			title={m.board_alone_title()}
			text={m.board_alone_text()}
			icon="users"
			headingLevel={2}
		/>
	{:else if data.state === 'not_joined'}
		<EmptyState title={m.board_off_title()} text={m.board_off_text()} icon="users" headingLevel={2}>
			{#snippet action()}
				<form method="POST" action="?/join" use:enhance>
					<Button type="submit" icon="plus">{m.board_join()}</Button>
				</form>
			{/snippet}
		</EmptyState>
	{:else}
		<section aria-label={m.board_caption()}>
			<Card>
				<p class="text-caption text-ink-muted">
					{m.board_week({ date: weekText })} · {m.board_cap({ cap: data.cap })}
				</p>
				<div class="mt-3">
					<Table
						caption={m.board_caption()}
						{columns}
						rows={data.board.top}
						rowKey={(row: Row) => `top-${row.rank}-${row.name}`}
						{cell}
					/>
				</div>
				{#if data.board.nearby.length > 0}
					{#if data.board.hidden > 0}
						<p class="mt-3 text-caption text-ink-muted">
							{m.board_gap({ count: data.board.hidden })}
						</p>
					{/if}
					<div class="mt-3">
						<Table
							caption={m.board_caption()}
							{columns}
							rows={data.board.nearby}
							rowKey={(row: Row) => `near-${row.rank}-${row.name}`}
							{cell}
						/>
					</div>
				{/if}
				<form method="POST" action="?/leave" use:enhance class="mt-4">
					<Button type="submit" variant="secondary">{m.board_leave()}</Button>
				</form>
			</Card>
		</section>
	{/if}
</div>
