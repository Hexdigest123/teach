<script lang="ts">
	import ChoiceInput from '#lib/components/answer/ChoiceInput.svelte';
	import CodeEditor from '#lib/components/answer/CodeEditor.svelte';
	import GapsInput from '#lib/components/answer/GapsInput.svelte';
	import MathField from '#lib/components/answer/MathField.svelte';
	import MatrixInput from '#lib/components/answer/MatrixInput.svelte';
	import OrderingInput from '#lib/components/answer/OrderingInput.svelte';
	import SetInput from '#lib/components/answer/SetInput.svelte';
	import StepsInput from '#lib/components/answer/StepsInput.svelte';
	import type { GapPart } from '#lib/components/answer/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { ClientItem } from '@teach/core';

	interface Props {
		/** What a learner would be given: the layout of the input, never the key. */
		item: ClientItem;
	}

	let { item }: Props = $props();

	const legend = $derived(m.author_preview_input());
	const layout = $derived(item.layout);
	const parts = $derived<GapPart[]>(
		layout.kind === 'gaps'
			? [
					{ kind: 'text', text: item.promptMd },
					...layout.gaps.map((gap): GapPart => ({
						kind: 'gap',
						id: gap.id,
						options: gap.options?.map((option) => option.textMd)
					}))
				]
			: []
	);
</script>

<div class="max-w-xl">
	{#if layout.kind === 'math'}
		<MathField label={legend} disabled keyboard="off" />
	{:else if layout.kind === 'set'}
		<SetInput label={legend} kind="both" disabled />
	{:else if layout.kind === 'steps'}
		<StepsInput {legend} disabled initial={1} />
	{:else if layout.kind === 'matrix'}
		<MatrixInput {legend} rows={layout.rows} columns={layout.cols} disabled />
	{:else if layout.kind === 'choice'}
		<ChoiceInput
			{legend}
			mode={layout.multiple ? 'multiple' : 'single'}
			options={layout.options.map((option) => ({ id: option.id, label: option.textMd }))}
			disabled
		/>
	{:else if layout.kind === 'ordering'}
		<OrderingInput
			{legend}
			items={layout.pieces.map((piece) => ({ id: piece.id, label: piece.textMd }))}
			disabled
		/>
	{:else if layout.kind === 'gaps'}
		<GapsInput {legend} {parts} disabled />
	{:else if layout.kind === 'code'}
		<CodeEditor label={legend} value={layout.starterCode} disabled rows={8} />
	{/if}
</div>
