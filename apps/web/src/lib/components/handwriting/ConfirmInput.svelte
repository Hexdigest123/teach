<script lang="ts">
	import { onMount } from 'svelte';
	import type { Transcription } from '@teach/handwriting';
	import { m } from '#lib/paraglide/messages.js';
	import type { CurrentTask } from '#lib/study/types.ts';
	import Skeleton from '../Skeleton.svelte';
	import CodeEditor from '../answer/CodeEditor.svelte';
	import GapsInput from '../answer/GapsInput.svelte';
	import MathField from '../answer/MathField.svelte';
	import MatrixInput from '../answer/MatrixInput.svelte';
	import SetInput from '../answer/SetInput.svelte';
	import StepsInput from '../answer/StepsInput.svelte';
	import {
		emptyMath,
		type GapsValue,
		type MathValue,
		type MatrixValue,
		type StepsValue
	} from '../answer/types.ts';
	import { prefillOf } from './answer.ts';

	interface Props {
		task: CurrentTask;
		transcription: Transcription;
		disabled?: boolean;
		/** The plain value of the inputs, the same shape as a typed answer; null while it is not ready. */
		onchange: (value: unknown) => void;
		error?: string | null;
	}

	let { task, transcription, disabled = false, onchange, error = null }: Props = $props();

	const layout = $derived(task.item.layout);

	let ready = $state(false);
	let math = $state<MathValue>(emptyMath());
	let matrix = $state<MatrixValue | undefined>(undefined);
	let steps = $state<StepsValue | undefined>(undefined);
	let gaps = $state<GapsValue>({});
	let code = $state('');

	const formula = (value: MathValue) => ({ latex: value.latex, json: value.json });

	function reportMath(value: MathValue) {
		onchange(value.json === null ? null : formula(value));
	}

	function reportMatrix(value: MatrixValue) {
		matrix = value;
		const complete =
			value.cells.length > 0 && value.cells.every((row) => row.every((cell) => cell.json !== null));
		onchange(complete ? { cells: value.cells.map((row) => row.map(formula)) } : null);
	}

	function reportSteps(value: StepsValue) {
		steps = value;
		const complete = value.steps.length > 0 && value.steps.every((step) => step.math.json !== null);
		onchange(
			complete
				? { steps: value.steps.map((step) => ({ math: formula(step.math), note: step.note })) }
				: null
		);
	}

	function reportGaps(value: GapsValue) {
		gaps = value;
		const parts = task.gapParts?.filter((part) => part.kind === 'gap') ?? [];
		onchange(parts.every((part) => (value[part.id] ?? '').trim() !== '') ? value : null);
	}

	function reportCode(value: string) {
		code = value;
		onchange(value.trim() === '' ? null : value);
	}

	onMount(() => {
		void prefillOf(transcription).then((prefill) => {
			math = prefill.math;
			matrix = prefill.matrix;
			steps = prefill.steps;
			gaps = prefill.gaps;
			code = prefill.code;
			ready = true;
			// The reading is an answer already; the person may confirm it as it stands.
			if (layout.kind === 'math' || layout.kind === 'set') reportMath(math);
			else if (layout.kind === 'matrix' && matrix) reportMatrix(matrix);
			else if (layout.kind === 'steps' && steps) reportSteps(steps);
			else if (layout.kind === 'gaps') reportGaps(gaps);
			else if (layout.kind === 'code') reportCode(code);
		});
	});
</script>

<!--
	@component
	The reading of a photographed answer in the same inputs that a typed answer uses, filled in.
	Whatever the person leaves here is what gets checked; the photo is only for comparing.
-->
<div class="area">
	{#if !ready}
		<div aria-busy="true" aria-label={m.handwriting_loading()}>
			<Skeleton variant="block" height="5rem" />
		</div>
	{:else if layout.kind === 'math'}
		<MathField
			label={m.handwriting_reading_label()}
			bind:value={math}
			onchange={reportMath}
			{disabled}
			{error}
		/>
	{:else if layout.kind === 'set'}
		<SetInput
			label={m.handwriting_reading_label()}
			bind:value={math}
			onchange={reportMath}
			{disabled}
			{error}
		/>
	{:else if layout.kind === 'matrix'}
		<MatrixInput
			legend={m.handwriting_reading_label()}
			value={matrix}
			rows={matrix?.cells.length ?? layout.rows ?? 2}
			columns={matrix?.cells[0]?.length ?? layout.cols ?? 2}
			resizable={layout.rows === undefined || layout.cols === undefined}
			onchange={reportMatrix}
			{disabled}
			{error}
		/>
	{:else if layout.kind === 'steps'}
		<StepsInput
			legend={m.handwriting_reading_label()}
			value={steps}
			onchange={reportSteps}
			{disabled}
			{error}
		/>
	{:else if layout.kind === 'gaps'}
		<GapsInput
			legend={m.handwriting_reading_label()}
			parts={task.gapParts ?? []}
			value={gaps}
			onchange={reportGaps}
			{disabled}
			{error}
		/>
	{:else if layout.kind === 'code'}
		<CodeEditor
			label={m.handwriting_reading_label()}
			value={code}
			onchange={reportCode}
			{disabled}
			{error}
		/>
	{/if}
</div>

<style>
	.area {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
</style>
