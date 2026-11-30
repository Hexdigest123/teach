<script lang="ts" generics="Row">
	import type { Snippet } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import Button from './Button.svelte';
	import Icon from './Icon.svelte';
	import Link from './Link.svelte';
	import Skeleton from './Skeleton.svelte';
	import type { TableColumn, TableSort } from './types.ts';

	interface Props {
		/** What the table lists. It names the table and the region that scrolls. */
		caption: string;
		columns: TableColumn[];
		rows: Row[];
		rowKey: (row: Row) => string;
		/** The content of one cell. The table only gives it its place and its padding. */
		cell: Snippet<[Row, TableColumn]>;
		/** Dense is for review and admin screens. */
		density?: 'comfortable' | 'dense';
		verticalAlign?: 'middle' | 'top';
		/** Below this width the table scrolls sideways instead of squeezing its columns, such as "48rem". */
		minWidth?: string;
		loading?: boolean;
		/** Said once to assistive technology while the rows load. */
		loadingLabel?: string;
		skeletonRows?: number;
		/** Shown instead of the table when there are no rows: an EmptyState. */
		empty?: Snippet;
		/** Shown above the table, only while it is wider than its frame, such as "Swipe sideways for more columns". */
		scrollHint?: string;
		sort?: TableSort | null;
		onsort?: (column: string) => void;
		/**
		 * The address that orders by a column, for the header of a sortable column. With it
		 * the header is a link, which works without JavaScript and can be shared.
		 */
		sortHref?: (column: string) => string;
		/**
		 * More about a row, shown under it when its button is pressed. It makes every row
		 * expandable; the button is named by `expandLabel`.
		 */
		expanded?: Snippet<[Row]>;
		/** The name of the button of one row, such as "Details of 12:04, Ada, sign-in". */
		expandLabel?: (row: Row) => string;
		/** The header of the column of buttons. It is read and not shown. */
		expandHeader?: string;
		/** The table sits inside a card that draws the border. */
		bare?: boolean;
		class?: string;
	}

	let {
		caption,
		columns,
		rows,
		rowKey,
		cell,
		density = 'comfortable',
		verticalAlign = 'middle',
		minWidth,
		loading = false,
		loadingLabel,
		skeletonRows = 5,
		empty,
		scrollHint,
		sort = null,
		onsort,
		sortHref,
		expanded,
		expandLabel,
		expandHeader,
		bare = false,
		class: className
	}: Props = $props();

	const hydrated = useHydrated();
	const open = new SvelteSet<string>();
	// A column that collapses on a narrow table gives every row a panel for it.
	const collapsed = $derived(columns.filter((column) => column.collapse));
	const hasPanel = $derived(expanded !== undefined || collapsed.length > 0);
	const span = $derived(columns.length + (hasPanel ? 1 : 0));

	function toggle(key: string) {
		if (open.has(key)) open.delete(key);
		else open.add(key);
	}

	const uid = $props.id();
	const hintId = $derived(`${uid}-hint`);
	const showEmpty = $derived(!loading && rows.length === 0 && empty !== undefined);
	const placeholders = $derived(Array.from({ length: skeletonRows }, (_, index) => index));
	const widths = ['70%', '45%', '85%', '60%', '35%'];

	let scroller = $state<HTMLDivElement>();
	let overflowing = $state(false);

	// The hint is only worth showing when something is out of sight.
	$effect(() => {
		const frame = scroller;
		if (!frame) return;
		const measure = () => {
			overflowing = frame.scrollWidth > frame.clientWidth + 1;
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(frame);
		for (const child of frame.children) observer.observe(child);
		return () => observer.disconnect();
	});

	function ariaSort(column: TableColumn): 'ascending' | 'descending' | 'none' | undefined {
		if (!column.sortable) return undefined;
		return sort?.column === column.id ? sort.direction : 'none';
	}
</script>

<!--
	@component
	A semantic table: a caption, column headers, row headers where a column has
	them. It scrolls sideways inside its own frame on a phone and says so while
	it does; the frame can be reached with the keyboard. It shows an outline of
	its rows while they load and hands over to an EmptyState when there are
	none. Sorting is asked for with onsort, not done here.
-->
{#if showEmpty}
	{@render empty?.()}
{:else}
	<div class={['frame', className]} data-density={density} data-bare={bare || undefined}>
		{#if scrollHint && overflowing}
			<p id={hintId} class="scroll-hint">
				<Icon name="chevron-right" size="sm" />
				<span>{scrollHint}</span>
			</p>
		{/if}
		<!-- A table that scrolls is reached with the keyboard through its frame. -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div
			bind:this={scroller}
			role="region"
			aria-label={caption}
			aria-describedby={scrollHint && overflowing ? hintId : undefined}
			tabindex="0"
			class="scroller"
		>
			<table aria-busy={loading || undefined} data-align={verticalAlign} style:min-width={minWidth}>
				<caption class="sr-only">{caption}</caption>
				<thead>
					<tr>
						{#if hasPanel}
							<th
								scope="col"
								class="expander"
								data-narrow-only={expanded === undefined || undefined}
							>
								<span class="sr-only">{expandHeader}</span>
							</th>
						{/if}
						{#each columns as column (column.id)}
							<th
								scope="col"
								aria-sort={ariaSort(column)}
								data-align={column.align}
								data-collapse={column.collapse || undefined}
								style:min-width={column.minWidth}
							>
								{#if column.sortable}
									{@const icon =
										sort?.column === column.id
											? sort.direction === 'ascending'
												? 'sort-ascending'
												: 'sort-descending'
											: 'sort'}
									{#if sortHref}
										<Link class="sort" href={sortHref(column.id)}>
											<span class={column.headerHidden ? 'sr-only' : undefined}>
												{column.header}
											</span>
											<Icon name={icon} size="sm" />
										</Link>
									{:else}
										<button type="button" class="sort" onclick={() => onsort?.(column.id)}>
											<span class={column.headerHidden ? 'sr-only' : undefined}>
												{column.header}
											</span>
											<Icon name={icon} size="sm" />
										</button>
									{/if}
								{:else if column.headerHidden}
									<span class="sr-only">{column.header}</span>
								{:else}
									{column.header}
								{/if}
							</th>
						{/each}
					</tr>
				</thead>
				<tbody>
					{#if loading}
						{#each placeholders as placeholder (placeholder)}
							<tr aria-hidden="true">
								{#if hasPanel}
									<td class="expander" data-narrow-only={expanded === undefined || undefined}></td>
								{/if}
								{#each columns as column, index (column.id)}
									<td data-collapse={column.collapse || undefined}>
										<Skeleton width={widths[(placeholder + index) % widths.length]} />
									</td>
								{/each}
							</tr>
						{/each}
					{:else}
						{#each rows as row (rowKey(row))}
							{@const key = rowKey(row)}
							{@const panelId = `${uid}-panel-${key}`}
							<tr data-open={open.has(key) || undefined}>
								{#if hasPanel}
									<td class="expander" data-narrow-only={expanded === undefined || undefined}>
										<Button
											variant="quiet"
											size={density === 'dense' ? 'dense' : 'regular'}
											icon={open.has(key) ? 'chevron-down' : 'chevron-right'}
											aria-label={expandLabel?.(row) ?? expandHeader ?? ''}
											aria-expanded={open.has(key)}
											aria-controls={panelId}
											disabled={!hydrated.current}
											onclick={() => toggle(key)}
										/>
									</td>
								{/if}
								{#each columns as column (column.id)}
									{#if column.rowHeader}
										<th
											scope="row"
											data-nowrap={column.nowrap || undefined}
											data-align={column.align}
											data-collapse={column.collapse || undefined}
										>
											{@render cell(row, column)}
										</th>
									{:else}
										<td
											data-nowrap={column.nowrap || undefined}
											data-align={column.align}
											data-collapse={column.collapse || undefined}
										>
											{@render cell(row, column)}
										</td>
									{/if}
								{/each}
							</tr>
							{#if hasPanel}
								<tr
									id={panelId}
									class="panel"
									hidden={!open.has(key)}
									data-narrow-only={expanded === undefined || undefined}
								>
									<td colspan={span}>
										{#if collapsed.length > 0}
											<dl class="collapsed">
												{#each collapsed as column (column.id)}
													<div>
														<dt>{column.header}</dt>
														<dd>{@render cell(row, column)}</dd>
													</div>
												{/each}
											</dl>
										{/if}
										{#if expanded}
											{@render expanded(row)}
										{/if}
									</td>
								</tr>
							{/if}
						{/each}
					{/if}
				</tbody>
			</table>
		</div>
		{#if loading && loadingLabel}
			<p role="status" class="sr-only">{loadingLabel}</p>
		{/if}
	</div>
{/if}

<style>
	.frame {
		--pad-block: 0.875rem;
		--pad-inline: 1rem;
		--size: 1rem;

		display: grid;
		gap: 0.5rem;
		container-type: inline-size;
	}

	.frame[data-bare] {
		gap: 0;
	}

	.frame[data-density='dense'] {
		--pad-block: 0.5rem;
		--pad-inline: 0.75rem;
		--size: var(--text-caption);
	}

	.scroll-hint {
		display: flex;
		align-items: center;
		gap: 0.25rem;
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}

	/* Positioned, so that the text that is only read (sr-only) scrolls with the table and does not widen the page. */
	.scroller {
		position: relative;
		overflow-x: auto;
		border: 2px solid var(--line);
		border-radius: var(--radius-card);
		background-color: var(--surface-raised);
	}

	.frame[data-bare] .scroller {
		border: 0;
		border-radius: 0;
		background-color: transparent;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--size);
		text-align: start;
	}

	thead {
		background-color: var(--surface-sunken);
		font-size: var(--text-caption);
	}

	tbody tr {
		transition: background-color var(--motion-duration-press) var(--motion-ease-out);
	}

	tbody tr:not(.panel):hover {
		background-color: color-mix(in oklab, var(--surface-sunken) 45%, transparent);
	}

	th,
	td {
		padding: var(--pad-block) var(--pad-inline);
		text-align: start;
		vertical-align: middle;
	}

	table[data-align='top'] td,
	table[data-align='top'] th {
		vertical-align: top;
	}

	th {
		font-weight: 700;
	}

	thead th {
		white-space: nowrap;
	}

	/* A row header is the name of its row, so it keeps the weight of the text and not of a heading. */
	tbody th {
		font-weight: 500;
		overflow-wrap: anywhere;
	}

	[data-align='end'] {
		text-align: end;
	}

	[data-nowrap] {
		white-space: nowrap;
	}

	tbody tr {
		border-block-start: 2px solid var(--line);
	}

	.frame[data-density='comfortable'] :global(.sort) {
		min-height: 2.75rem;
		margin-block: -0.5rem;
	}

	.frame :global(.sort) {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		margin: calc(var(--pad-block) * -0.5) 0;
		padding: calc(var(--pad-block) * 0.5) 0;
		border-radius: var(--radius-control);
		color: inherit;
		font: inherit;
		font-weight: 700;
		text-decoration: none;
		cursor: pointer;
	}

	.frame :global(.sort:hover) {
		color: var(--accent-text);
	}

	th[aria-sort='ascending'] :global(.sort),
	th[aria-sort='descending'] :global(.sort) {
		color: var(--accent-text);
	}

	.expander {
		width: 1%;
		padding-inline-end: 0;
	}

	/* The details of a row are in a row of their own, under it. */
	.panel td {
		padding-block: 0.25rem var(--pad-block);
		background-color: var(--surface-sunken);
	}

	.panel {
		border-block-start: 0;
	}

	tr[data-open] {
		background-color: var(--surface-sunken);
	}

	.collapsed {
		display: none;
		gap: 0.5rem;
		margin: 0;
	}

	.collapsed dt {
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}

	.collapsed dd {
		margin: 0;
		overflow-wrap: anywhere;
	}

	@container (max-width: 40rem) {
		[data-collapse] {
			display: none;
		}

		.collapsed {
			display: grid;
		}
	}

	@container (min-width: 40.0625rem) {
		[data-narrow-only] {
			display: none;
		}
	}
</style>
