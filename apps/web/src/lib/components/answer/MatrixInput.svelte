<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import Button from '../Button.svelte';
	import AnswerGroup from './AnswerGroup.svelte';
	import MathControl from './MathControl.svelte';
	import { emptyMath, type MathValue, type MatrixValue } from './types.ts';

	interface Props {
		legend: string;
		/** The grid. Empty starts with `rows` by `columns` empty cells. */
		value?: MatrixValue;
		onchange?: (value: MatrixValue) => void;
		rows?: number;
		columns?: number;
		/** The person may add and remove rows, columns, or neither (the task states the shape). */
		resizable?: boolean;
		/** A vector is one column and has no columns to add. */
		vector?: boolean;
		hint?: string;
		error?: string | null;
		legendHidden?: boolean;
		disabled?: boolean;
		readonly?: boolean;
		class?: string;
	}

	let {
		legend,
		value = $bindable({ cells: [] }),
		onchange,
		rows = 2,
		columns = 2,
		resizable = true,
		vector = false,
		hint,
		error,
		legendHidden = false,
		disabled = false,
		readonly = false,
		class: className
	}: Props = $props();

	const width = $derived(vector ? 1 : columns);
	const cells = $derived(
		value.cells.length > 0
			? value.cells
			: Array.from({ length: rows }, () => Array.from({ length: width }, emptyMath))
	);
	const columnCount = $derived(cells[0]?.length ?? width);
	const locked = $derived(disabled || readonly);

	function commit(next: MathValue[][]) {
		value = { cells: next };
		onchange?.(value);
	}

	function set(row: number, column: number, cell: MathValue) {
		commit(cells.map((line, r) => line.map((old, c) => (r === row && c === column ? cell : old))));
	}

	const addRow = () => commit([...cells, Array.from({ length: columnCount }, emptyMath)]);
	const removeRow = () => commit(cells.slice(0, -1));
	const addColumn = () => commit(cells.map((line) => [...line, emptyMath()]));
	const removeColumn = () => commit(cells.map((line) => line.slice(0, -1)));
</script>

<!--
	@component
	A matrix or a vector as a grid of math fields. Every cell is named by its
	row and column. Rows and columns can be added and removed, down to one.
	The value is the grid of formulas, each as LaTeX and MathJSON.
-->
<AnswerGroup {legend} {hint} {error} {legendHidden} {disabled} class={className}>
	<div class="scroll">
		<div class="grid" style:--columns={columnCount}>
			{#each cells as line, row (row)}
				{#each line as cell, column (column)}
					<MathControl
						label={m.answer_matrix_cell({ row: row + 1, column: column + 1 })}
						value={cell}
						{disabled}
						{readonly}
						invalid={!!error}
						onchange={(next: MathValue) => set(row, column, next)}
					/>
				{/each}
			{/each}
		</div>
	</div>
	{#if resizable && !locked}
		<div class="actions">
			<Button variant="secondary" size="dense" icon="plus" onclick={addRow}>
				{m.answer_matrix_add_row()}
			</Button>
			<Button
				variant="quiet"
				size="dense"
				icon="close"
				disabled={cells.length <= 1}
				onclick={removeRow}
			>
				{m.answer_matrix_remove_row()}
			</Button>
			{#if !vector}
				<Button variant="secondary" size="dense" icon="plus" onclick={addColumn}>
					{m.answer_matrix_add_column()}
				</Button>
				<Button
					variant="quiet"
					size="dense"
					icon="close"
					disabled={columnCount <= 1}
					onclick={removeColumn}
				>
					{m.answer_matrix_remove_column()}
				</Button>
			{/if}
		</div>
	{/if}
</AnswerGroup>

<style>
	.scroll {
		overflow-x: auto;
		padding: 0.25rem;
	}

	.grid {
		display: grid;
		grid-template-columns: repeat(var(--columns), minmax(5.5rem, 1fr));
		gap: 0.5rem;
		width: max-content;
		min-width: 100%;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
</style>
