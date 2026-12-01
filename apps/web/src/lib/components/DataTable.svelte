<script lang="ts" generics="Row">
	import { tick, type Snippet } from 'svelte';
	import { refreshAll } from '$app/navigation';
	import { m } from '#lib/paraglide/messages.js';
	import {
		isNarrowed,
		lastPage,
		nextSort,
		parseSort,
		rowRange,
		tableHref,
		type TableView
	} from '#lib/table-query.ts';
	import Button from './Button.svelte';
	import Card from './Card.svelte';
	import EmptyState from './EmptyState.svelte';
	import ErrorState from './ErrorState.svelte';
	import Field from './Field.svelte';
	import Icon from './Icon.svelte';
	import Input from './Input.svelte';
	import Link from './Link.svelte';
	import Pagination from './Pagination.svelte';
	import Select from './Select.svelte';
	import Table from './Table.svelte';
	import type { DataColumn, DataFilter, TableSort } from './types.ts';

	interface Props {
		/** What the table lists. It names the table, its region and its search. */
		caption: string;
		/** The path of the page, without a query: the table writes its own links and form from it. */
		path: string;
		/** The state of the table as the server read it. See `readTableState` and `finishView`. */
		table: TableView;
		columns: DataColumn<Row>[];
		rows: Row[];
		rowKey: (row: Row) => string;
		/** The content of a cell of a column that has no `value`. */
		cell?: Snippet<[Row, DataColumn<Row>]>;
		/** The label of the search field, such as "Search by address". */
		searchLabel: string;
		filters?: DataFilter[];
		/** More about a row, behind its disclosure button. */
		expanded?: Snippet<[Row]>;
		/** The name of the disclosure button of one row. */
		expandLabel?: (row: Row) => string;
		/** Actions of the table as a whole, such as "Invite someone", or bulk actions. They sit in the toolbar. */
		actions?: Snippet;
		/** Shown when the list is empty and nothing narrows it: an EmptyState. */
		empty: Snippet;
		/** Shown when a search or a filter leaves nothing. A plain one is drawn when this is left out. */
		noMatch?: Snippet;
		/** The rows are on their way: an outline of them is shown, and the toolbar stays. */
		loading?: boolean;
		/** The list could not be read. */
		error?: boolean;
		/** Dense is for review and admin screens; settings and study screens use regular. */
		size?: 'regular' | 'dense';
		verticalAlign?: 'middle' | 'top';
		class?: string;
	}

	let {
		caption,
		path,
		table,
		columns,
		rows,
		rowKey,
		cell: cellSnippet,
		searchLabel,
		filters = [],
		expanded,
		expandLabel,
		actions,
		empty: emptySnippet,
		noMatch,
		loading = false,
		error = false,
		size = 'dense',
		verticalAlign = 'middle',
		class: className
	}: Props = $props();

	const sortable = $derived(columns.filter((column) => column.sortable && !column.headerHidden));
	const sort = $derived.by<TableSort | null>(() => {
		const { column, direction } = parseSort(table.sort);
		return sortable.some((candidate) => candidate.id === column)
			? { column, direction: direction === 'asc' ? 'ascending' : 'descending' }
			: null;
	});
	const sortOptions = $derived(
		sortable.flatMap((column) => [
			{ value: column.id, label: m.ui_datatable_sort_asc({ column: column.header }) },
			{ value: `-${column.id}`, label: m.ui_datatable_sort_desc({ column: column.header }) }
		])
	);
	const sizeOptions = $derived(
		table.pageSizes.map((size) => ({ value: String(size), label: String(size) }))
	);
	const narrowed = $derived(isNarrowed(table));
	const activeFilters = $derived(
		Object.values(table.filters).filter((value) => value !== '').length
	);
	const customised = $derived(
		narrowed || table.sort !== table.defaultSort || table.pageSize !== table.defaultPageSize
	);

	const range = $derived(rowRange(table, rows.length));
	const last = $derived(lastPage(table));
	const here = (change = {}) => tableHref(path, table, change);

	function pageLink(page: number): string {
		return here({ page });
	}

	function summary(): string {
		return m.ui_datatable_summary({ from: range.from, to: range.to, total: table.total });
	}

	let form = $state<HTMLFormElement>();
	let more = $state<HTMLDetailsElement>();

	// On a narrow screen the filters, the order and the size are behind a button, open only when they say something.
	$effect(() => {
		const narrow = (more?.parentElement?.clientWidth ?? Infinity) < 640;
		if (more && narrow && !customised) more.open = false;
	});

	/**
	 * The form asks with GET, and the router of the app answers it without a reload. What is
	 * empty or the default is taken out of the address before it is built, so that the plain
	 * address stays the plain address. A change of anything starts again at the first page.
	 */
	function tidy(event: FormDataEvent) {
		const data = event.formData;
		for (const [name, value] of [...data.entries()]) {
			const text = typeof value === 'string' ? value.trim() : '';
			const isDefault =
				(name === 'size' && text === String(table.defaultPageSize)) ||
				(name === 'sort' && text === table.defaultSort);
			if (text === '' || isDefault) data.delete(name);
			else data.set(name, text);
		}
	}

	function sortHref(id: string): string {
		const column = columns.find((candidate) => candidate.id === id);
		return here({ sort: nextSort(table, id, column?.firstDirection) });
	}

	// The chosen value reaches the field that the form sends after the next update.
	async function applyOnChange() {
		await tick();
		form?.requestSubmit();
	}
</script>

<!--
	@component
	One list, in one card: the toolbar on top with the search, the filters, the
	order and the page size and the actions of the whole list, then the table,
	then the pages. All of its state is in the address, so a reload, the back
	button and a shared link show the same rows, and the headers and the pages
	are links, so that they work without JavaScript. The toolbar is a form that
	asks with GET. A row can open to show more of itself, and on a narrow
	screen the columns marked `collapse` go into that opening.
-->
<section class={['data-table', className]} aria-label={caption}>
	<Card padding="none" class="card">
		<div class="toolbar">
			<form
				bind:this={form}
				method="GET"
				action={path}
				role="search"
				aria-label={caption}
				class="search-form"
				onformdata={tidy}
				data-sveltekit-reset="false"
			>
				<div class="primary">
					<Field label={searchLabel}>
						<Input
							name="q"
							type="search"
							{size}
							value={table.q}
							maxlength={200}
							autocomplete="off"
						/>
					</Field>
					<Button type="submit" variant="secondary" {size} icon="search">
						{m.ui_datatable_apply()}
					</Button>
					{#if actions}
						<div class="actions">{@render actions()}</div>
					{/if}
				</div>
				<details bind:this={more} class="more" open>
					<summary class="more-summary">
						<Icon name="chevron-down" size="sm" />
						<span>{m.ui_datatable_more()}</span>
						{#if activeFilters > 0}<span class="count">{activeFilters}</span>{/if}
					</summary>
					<div class="controls">
						{#each filters as filter (filter.id)}
							<Field label={filter.label}>
								{#if filter.kind === 'date'}
									<Input
										name={filter.id}
										type="date"
										{size}
										value={table.filters[filter.id] ?? ''}
									/>
								{:else if filter.kind === 'text'}
									<Input
										name={filter.id}
										type="search"
										{size}
										value={table.filters[filter.id] ?? ''}
										maxlength={filter.maxlength ?? 254}
										autocomplete="off"
									/>
								{:else}
									<Select
										name={filter.id}
										{size}
										options={filter.options}
										value={table.filters[filter.id] ?? ''}
										onchange={applyOnChange}
									/>
								{/if}
							</Field>
						{/each}
						{#if sortOptions.length > 0}
							<Field label={m.ui_datatable_sort()}>
								<Select
									name="sort"
									{size}
									options={sortOptions}
									value={table.sort}
									onchange={applyOnChange}
								/>
							</Field>
						{/if}
						<Field label={m.ui_datatable_size()}>
							<Select
								name="size"
								{size}
								options={sizeOptions}
								value={String(table.pageSize)}
								onchange={applyOnChange}
							/>
						</Field>
						{#if customised}
							<Link href={path} class="reset">{m.ui_datatable_reset()}</Link>
						{/if}
					</div>
				</details>
			</form>
		</div>

		<div class="body" aria-busy={loading}>
			{#if error}
				<ErrorState
					level={2}
					{size}
					title={m.ui_datatable_error_title()}
					text={m.ui_datatable_error_text()}
					retryLabel={m.ui_datatable_retry()}
					onretry={() => refreshAll()}
				/>
			{:else}
				<Table
					{caption}
					{columns}
					{rows}
					{rowKey}
					density={size === 'dense' ? 'dense' : 'comfortable'}
					{verticalAlign}
					{loading}
					loadingLabel={m.ui_loading()}
					skeletonRows={Math.min(table.pageSize, 5)}
					{sort}
					{sortHref}
					{expanded}
					{expandLabel}
					expandHeader={m.ui_datatable_details()}
					bare
					minWidth={columns.some((column) => column.collapse) ? undefined : '40rem'}
					scrollHint={m.ui_table_scroll_hint()}
				>
					{#snippet cell(row: Row, column: DataColumn<Row>)}
						{#if column.value}
							{column.value(row) ?? ''}
						{:else}
							{@render cellSnippet?.(row, column)}
						{/if}
					{/snippet}
					{#snippet empty()}
						{#if narrowed}
							{#if noMatch}
								{@render noMatch()}
							{:else}
								<EmptyState
									icon="search"
									title={m.ui_datatable_no_match_title()}
									text={m.ui_datatable_no_match_text()}
									compact
								>
									{#snippet action()}
										<Link href={path}>{m.ui_datatable_reset()}</Link>
									{/snippet}
								</EmptyState>
							{/if}
						{:else}
							{@render emptySnippet()}
						{/if}
					{/snippet}
				</Table>
			{/if}
		</div>

		{#if !error && !loading && table.total > 0}
			<div class="footer">
				<Pagination
					label={m.ui_datatable_pages({ name: caption })}
					labels={{
						first: m.ui_datatable_first(),
						previous: m.ui_page_previous(),
						next: m.ui_datatable_next(),
						last: m.ui_datatable_last()
					}}
					summary={summary()}
					first={table.page > 1 ? pageLink(1) : null}
					previous={table.page > 1 ? pageLink(table.page - 1) : null}
					next={table.page < last ? pageLink(table.page + 1) : null}
					last={table.page < last ? pageLink(last) : null}
				/>
			</div>
		{/if}
		<p aria-live="polite" class="sr-only">
			{#if !loading && !error}{m.ui_datatable_results({ total: table.total })}{/if}
		</p>
	</Card>
</section>

<style>
	.data-table {
		container-type: inline-size;
	}

	.data-table :global(.card) {
		overflow: hidden;
	}

	.toolbar {
		padding: 0.75rem 1rem;
		border-block-end: 2px solid var(--line);
	}

	.search-form {
		display: grid;
		gap: 0.75rem;
		min-width: 0;
	}

	.primary {
		display: flex;
		align-items: flex-end;
		gap: 0.5rem;
		min-width: 0;
	}

	.primary > :global(:first-child) {
		flex: 1;
		min-width: 0;
	}

	.more-summary {
		display: none;
	}

	/*
	 * The filters, the order and the size share one grid: equal columns with a clear gutter,
	 * as many as the table is wide, and wide enough for an order such as "Exam weight,
	 * descending". A control never grows past its column.
	 */
	.controls {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr));
		align-items: end;
		gap: 1rem 1.25rem;
	}

	.controls > :global(*) {
		min-width: 0;
	}

	/* A wide table always shows its filters, whatever the state of the disclosure was on a phone. */
	.more::details-content {
		content-visibility: visible;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-inline-start: auto;
	}

	.body {
		min-width: 0;
	}

	.footer {
		padding: 0.75rem 1rem;
		border-block-start: 2px solid var(--line);
	}

	:global(.reset) {
		display: inline-flex;
		align-items: center;
		min-height: 2.75rem;
		padding: 0 0.25rem;
	}

	@container (max-width: 40rem) {
		.toolbar {
			padding: 0.75rem;
		}

		.more:not([open])::details-content {
			content-visibility: hidden;
		}

		.more-summary {
			display: inline-flex;
			align-items: center;
			gap: 0.375rem;
			min-height: 2.75rem;
			cursor: pointer;
			font-weight: 700;
			list-style: none;
		}

		.more-summary::-webkit-details-marker {
			display: none;
		}

		.more[open] .more-summary :global(svg) {
			transform: rotate(180deg);
		}

		.count {
			min-width: 1.25rem;
			padding: 0 0.375rem;
			border-radius: 999px;
			background-color: var(--accent-text);
			color: var(--surface-raised);
			font-size: var(--text-caption);
			text-align: center;
		}

		.controls {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.primary {
			flex-wrap: wrap;
		}

		.actions {
			flex-basis: 100%;
			margin-inline-start: 0;
		}
	}
</style>
