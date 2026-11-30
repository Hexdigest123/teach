<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { CurrentTask } from '#lib/study/types.ts';
	import ChoiceInput from '../answer/ChoiceInput.svelte';
	import CodeEditor from '../answer/CodeEditor.svelte';
	import GapsInput from '../answer/GapsInput.svelte';
	import MathField from '../answer/MathField.svelte';
	import MatrixInput from '../answer/MatrixInput.svelte';
	import OrderingInput from '../answer/OrderingInput.svelte';
	import SetInput from '../answer/SetInput.svelte';
	import StepsInput from '../answer/StepsInput.svelte';
	import {
		seedChoice,
		seedCode,
		seedGaps,
		seedMath,
		seedMatrix,
		seedOrder,
		seedSteps
	} from '../answer/seed.ts';
	import {
		emptyMath,
		type ChoiceValue,
		type GapsValue,
		type MathValue,
		type MatrixValue,
		type OrderingValue,
		type StepsValue
	} from '../answer/types.ts';

	interface Props {
		task: CurrentTask;
		disabled?: boolean;
		/** The plain value of the input, or null while there is no answer to send yet. */
		onchange: (value: unknown) => void;
		/** Shown under the input when a submit was refused for lack of an answer. */
		error?: string | null;
		/** A plain value saved earlier, which the input starts with: a sitting that is resumed. */
		initial?: unknown;
	}

	let { task, disabled = false, onchange, error = null, initial = null }: Props = $props();

	const layout = $derived(task.item.layout);
	const plain = (text: string) => text.replaceAll('$', '');

	// The input starts with the saved value, once: the task is keyed, so a new task is a new component.
	// svelte-ignore state_referenced_locally
	const start = initial;
	let math = $state<MathValue>(seedMath(start) ?? emptyMath());
	let matrix = $state<MatrixValue | undefined>(seedMatrix(start));
	let steps = $state<StepsValue | undefined>(seedSteps(start));
	let chosen = $state<ChoiceValue>(seedChoice(start));
	let order = $state<OrderingValue>([]);
	let gaps = $state<GapsValue>(seedGaps(start));
	let code = $state('');

	const formula = (value: MathValue) => ({ latex: value.latex, json: value.json });

	function reportMath(value: MathValue) {
		onchange(value.json === null ? null : formula(value));
	}

	function reportMatrix(value: MatrixValue) {
		matrix = value;
		const ready =
			value.cells.length > 0 && value.cells.every((row) => row.every((c) => c.json !== null));
		onchange(ready ? { cells: value.cells.map((row) => row.map(formula)) } : null);
	}

	function reportSteps(value: StepsValue) {
		steps = value;
		const ready = value.steps.length > 0 && value.steps.every((step) => step.math.json !== null);
		onchange(
			ready
				? { steps: value.steps.map((step) => ({ math: formula(step.math), note: step.note })) }
				: null
		);
	}

	function reportChoice(value: ChoiceValue) {
		chosen = value;
		onchange(value.length > 0 ? value : null);
	}

	function reportOrder(value: OrderingValue) {
		order = value;
		onchange(value);
	}

	function reportGaps(value: GapsValue) {
		gaps = value;
		const parts = task.gapParts?.filter((part) => part.kind === 'gap') ?? [];
		const ready = parts.every((part) => (value[part.id] ?? '').trim() !== '');
		onchange(ready ? value : null);
	}

	function reportCode(value: string) {
		code = value;
		onchange(value.trim() === '' ? null : value);
	}

	onMount(() => {
		// An ordering is an answer as it stands; so is the code of a stub that is changed later.
		if (layout.kind === 'ordering') {
			const pieces = layout.pieces.map((piece) => piece.id);
			const saved = seedOrder(start, pieces);
			if (saved === null) reportOrder(pieces);
			else order = saved;
		}
		if (layout.kind === 'code') code = seedCode(start) ?? layout.starterCode;
	});
</script>

<!--
	@component
	The answer input of one task, chosen by the layout of its client item. It reports the plain
	value of the input to the player, which sends it to the server; what that value means for
	the checker is decided there.
-->
<div class="area">
	{#if layout.kind === 'math'}
		<MathField
			label={m.study_answer_legend()}
			bind:value={math}
			onchange={reportMath}
			{disabled}
			{error}
		/>
	{:else if layout.kind === 'set'}
		<SetInput
			label={m.study_answer_legend()}
			bind:value={math}
			onchange={reportMath}
			{disabled}
			{error}
		/>
	{:else if layout.kind === 'matrix'}
		<MatrixInput
			legend={m.study_answer_legend()}
			value={matrix}
			rows={layout.rows ?? 2}
			columns={layout.cols ?? 2}
			resizable={layout.rows === undefined || layout.cols === undefined}
			onchange={reportMatrix}
			{disabled}
			{error}
		/>
	{:else if layout.kind === 'steps'}
		<StepsInput
			legend={m.study_answer_legend()}
			value={steps}
			onchange={reportSteps}
			{disabled}
			{error}
		/>
	{:else if layout.kind === 'choice'}
		<ChoiceInput
			legend={m.study_answer_legend()}
			options={layout.options.map((option) => ({
				id: option.id,
				label: plain(option.textMd),
				html: task.richText[option.id]
			}))}
			mode={layout.multiple ? 'multiple' : 'single'}
			value={chosen}
			onchange={reportChoice}
			{disabled}
			{error}
		/>
	{:else if layout.kind === 'ordering'}
		<OrderingInput
			legend={m.study_answer_legend()}
			items={layout.pieces.map((piece) => ({
				id: piece.id,
				label: plain(piece.textMd),
				html: task.richText[piece.id]
			}))}
			value={order}
			onchange={reportOrder}
			{disabled}
			{error}
		/>
	{:else if layout.kind === 'gaps'}
		<GapsInput
			legend={m.study_answer_legend()}
			parts={task.gapParts ?? []}
			value={gaps}
			onchange={reportGaps}
			{disabled}
			{error}
		/>
	{:else if layout.kind === 'code'}
		<CodeEditor
			label={m.study_answer_legend()}
			value={code}
			onchange={reportCode}
			{disabled}
			{error}
		/>
		{#if layout.visibleTests.length > 0}
			<ul class="tests">
				{#each layout.visibleTests as test, index (index)}
					<li>
						<code>{test.name ?? JSON.stringify(test.input)}</code> <span aria-hidden="true">→</span>
						<code>{JSON.stringify(test.output)}</code>
					</li>
				{/each}
			</ul>
		{/if}
	{/if}
</div>

<style>
	.area {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.tests {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		margin: 0;
		padding: 0;
		list-style: none;
		color: var(--ink-muted);
		font-size: 0.875rem;
	}
</style>
