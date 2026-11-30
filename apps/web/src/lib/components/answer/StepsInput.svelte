<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import Button from '../Button.svelte';
	import Input from '../Input.svelte';
	import AnswerGroup from './AnswerGroup.svelte';
	import MathControl from './MathControl.svelte';
	import { emptyMath, type MathValue, type StepsValue, type StepValue } from './types.ts';

	interface Props {
		legend: string;
		/** The lines of the derivation, first to last. Empty starts with one empty line. */
		value?: StepsValue;
		onchange?: (value: StepsValue) => void;
		/** Lines that are there from the start. */
		initial?: number;
		hint?: string;
		error?: string | null;
		legendHidden?: boolean;
		disabled?: boolean;
		readonly?: boolean;
		class?: string;
	}

	let {
		legend,
		value = $bindable({ steps: [] }),
		onchange,
		initial = 1,
		hint,
		error,
		legendHidden = false,
		disabled = false,
		readonly = false,
		class: className
	}: Props = $props();

	const blank = (): StepValue => ({ math: emptyMath(), note: '' });
	let counter = 0;
	const newKey = () => `step-${counter++}`;

	/** One stable key per line, so that moving a line moves its editor and not its text. */
	let keys: string[] = $state([]);
	const steps = $derived(
		value.steps.length > 0 ? value.steps : Array.from({ length: initial }, blank)
	);
	$effect.pre(() => {
		if (keys.length !== steps.length) keys = steps.map((_, index) => keys[index] ?? newKey());
	});
	const locked = $derived(disabled || readonly);

	function commit(next: StepValue[], nextKeys: string[] = keys) {
		keys = nextKeys;
		value = { steps: next };
		onchange?.(value);
	}

	const change = (index: number, patch: Partial<StepValue>) =>
		commit(steps.map((step, i) => (i === index ? { ...step, ...patch } : step)));

	function add() {
		commit([...steps, blank()], [...keys, newKey()]);
	}

	function remove(index: number) {
		commit(
			steps.filter((_, i) => i !== index),
			keys.filter((_, i) => i !== index)
		);
	}

	function swap(index: number, other: number) {
		const next = [...steps];
		const nextKeys = [...keys];
		[next[index], next[other]] = [next[other], next[index]];
		[nextKeys[index], nextKeys[other]] = [nextKeys[other], nextKeys[index]];
		commit(next, nextKeys);
	}
</script>

<!--
	@component
	A derivation: a list of math lines, each with a note in words if the
	person wants one. Lines can be added, removed and moved up and down; the
	order is the order of the derivation. The value is the list of lines, each
	with its formula (LaTeX and MathJSON) and its note.
-->
<AnswerGroup {legend} {hint} {error} {legendHidden} {disabled} class={className}>
	<ol class="list">
		{#each steps as step, index (keys[index] ?? index)}
			<li class="step">
				<span class="position" aria-hidden="true">{index + 1}</span>
				<div class="fields">
					<MathControl
						label={m.answer_step_math({ position: index + 1 })}
						value={step.math}
						{disabled}
						{readonly}
						invalid={!!error}
						onchange={(math: MathValue) => change(index, { math })}
					/>
					<Input
						aria-label={m.answer_step_note({ position: index + 1 })}
						placeholder={m.answer_step_note_placeholder()}
						value={step.note}
						{disabled}
						{readonly}
						size="dense"
						autocomplete="off"
						oninput={(event: Event & { currentTarget: HTMLInputElement }) =>
							change(index, { note: event.currentTarget.value })}
					/>
				</div>
				{#if !locked}
					<div class="controls">
						<Button
							variant="quiet"
							icon="chevron-up"
							aria-label={m.answer_step_up({ position: index + 1 })}
							disabled={index === 0}
							onclick={() => swap(index, index - 1)}
						/>
						<Button
							variant="quiet"
							icon="chevron-down"
							aria-label={m.answer_step_down({ position: index + 1 })}
							disabled={index === steps.length - 1}
							onclick={() => swap(index, index + 1)}
						/>
						<Button
							variant="quiet"
							icon="trash"
							aria-label={m.answer_step_remove({ position: index + 1 })}
							disabled={steps.length <= 1}
							onclick={() => remove(index)}
						/>
					</div>
				{/if}
			</li>
		{/each}
	</ol>
	{#if !locked}
		<div>
			<Button variant="secondary" size="dense" icon="plus" onclick={add}>
				{m.answer_step_add()}
			</Button>
		</div>
	{/if}
</AnswerGroup>

<style>
	.list {
		display: grid;
		gap: 0.75rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.step {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: 0.5rem 0.75rem;
		align-items: start;
	}

	.position {
		display: grid;
		place-items: center;
		width: 1.75rem;
		height: 1.75rem;
		margin-block-start: 0.6rem;
		border-radius: 9999px;
		background-color: var(--surface-sunken);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		font-weight: 700;
	}

	.fields {
		display: grid;
		gap: 0.5rem;
		min-width: 0;
	}

	/* On a phone the buttons go under the line; wider, they sit beside it. */
	.controls {
		display: flex;
		grid-column: 2;
		gap: 0.25rem;
	}

	@media (min-width: 40rem) {
		.step {
			grid-template-columns: auto minmax(0, 1fr) auto;
		}

		.controls {
			grid-column: auto;
		}
	}
</style>
