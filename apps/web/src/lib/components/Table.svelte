<script lang="ts" generics="Row">
	import type { Snippet } from 'svelte';
	import Icon from './Icon.svelte';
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
		class: className
	}: Props = $props();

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
	<div class={['frame', className]} data-density={density}>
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
						{#each columns as column (column.id)}
							<th
								scope="col"
								aria-sort={ariaSort(column)}
								data-align={column.align}
								style:min-width={column.minWidth}
							>
								{#if column.sortable}
									<button type="button" class="sort" onclick={() => onsort?.(column.id)}>
										<span class={column.headerHidden ? 'sr-only' : undefined}>{column.header}</span>
										<Icon
											name={sort?.column === column.id
												? sort.direction === 'ascending'
													? 'sort-ascending'
													: 'sort-descending'
												: 'sort'}
											size="sm"
										/>
									</button>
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
								{#each columns as column, index (column.id)}
									<td>
										<Skeleton width={widths[(placeholder + index) % widths.length]} />
									</td>
								{/each}
							</tr>
						{/each}
					{:else}
						{#each rows as row (rowKey(row))}
							<tr>
								{#each columns as column (column.id)}
									{#if column.rowHeader}
										<th
											scope="row"
											data-nowrap={column.nowrap || undefined}
											data-align={column.align}
										>
											{@render cell(row, column)}
										</th>
									{:else}
										<td data-nowrap={column.nowrap || undefined} data-align={column.align}>
											{@render cell(row, column)}
										</td>
									{/if}
								{/each}
							</tr>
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

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--size);
		text-align: start;
	}

	thead {
		background-color: var(--surface-sunken);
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

	.sort {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		margin: calc(var(--pad-block) * -0.5) 0;
		padding: calc(var(--pad-block) * 0.5) 0;
		border-radius: var(--radius-control);
		font: inherit;
		font-weight: 700;
		cursor: pointer;
	}

	th[aria-sort='ascending'] .sort,
	th[aria-sort='descending'] .sort {
		color: var(--accent-text);
	}
</style>
