<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import Button from '../Button.svelte';
	import Field from '../Field.svelte';
	import MathControl from './MathControl.svelte';
	import { emptyMath, type MathHandle, type MathValue } from './types.ts';

	interface Props {
		label: string;
		/** A set, an interval, or either: picks the templates that are offered. */
		kind?: 'set' | 'interval' | 'both';
		value?: MathValue;
		onchange?: (value: MathValue) => void;
		hint?: string;
		error?: string | null;
		labelHidden?: boolean;
		disabled?: boolean;
		readonly?: boolean;
		class?: string;
	}

	let {
		label,
		kind = 'both',
		value = $bindable(emptyMath()),
		onchange,
		hint,
		error,
		labelHidden = false,
		disabled = false,
		readonly = false,
		class: className
	}: Props = $props();

	let api: MathHandle | undefined = $state();

	const templates = $derived([
		...(kind !== 'interval'
			? [{ name: m.answer_set_braces(), symbol: '{ }', latex: '\\left\\lbrace #?\\right\\rbrace' }]
			: []),
		...(kind !== 'set'
			? [
					{ name: m.answer_set_closed(), symbol: '[ ]', latex: '\\left[#?\\right]' },
					{ name: m.answer_set_open(), symbol: '( )', latex: '\\left(#?\\right)' },
					{ name: m.answer_set_closed_open(), symbol: '[ )', latex: '\\left[#?\\right)' },
					{ name: m.answer_set_open_closed(), symbol: '( ]', latex: '\\left(#?\\right]' }
				]
			: [])
	]);
</script>

<!--
	@component
	A set or an interval: a math field with a button for each template of
	braces and brackets, which puts it at the caret with the place to type
	selected. The value is the LaTeX and the MathJSON of the whole formula.
-->
<Field {label} {hint} {error} {labelHidden} class={className}>
	<MathControl bind:api bind:value {onchange} {disabled} {readonly} />
	{#if !disabled && !readonly}
		<div class="templates">
			{#each templates as template (template.latex)}
				<Button
					variant="secondary"
					size="dense"
					class="font-mono"
					aria-label={template.name}
					onclick={() => api?.insert(template.latex)}
				>
					{template.symbol}
				</Button>
			{/each}
		</div>
	{/if}
</Field>

<style>
	.templates {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
</style>
