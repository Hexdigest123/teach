<script lang="ts">
	import Field from '../Field.svelte';
	import MathControl from './MathControl.svelte';
	import { emptyMath, type MathHandle, type MathValue } from './types.ts';

	interface Props {
		label: string;
		hint?: string;
		error?: string | null;
		labelHidden?: boolean;
		value?: MathValue;
		onchange?: (value: MathValue) => void;
		disabled?: boolean;
		readonly?: boolean;
		placeholder?: string;
		keyboard?: 'touch' | 'off';
		class?: string;
	}

	let {
		label,
		hint,
		error,
		labelHidden = false,
		value = $bindable(emptyMath()),
		onchange,
		disabled = false,
		readonly = false,
		placeholder,
		keyboard = 'touch',
		class: className
	}: Props = $props();

	let api: MathHandle | undefined = $state();

	export function focus() {
		api?.focus();
	}
</script>

<!--
	@component
	A formula, written with the math keyboard: a number, an expression, a
	function. The value is the LaTeX for showing it again and the MathJSON for
	checking it (null while the formula is empty or does not parse). On touch
	devices the math keyboard opens with the focus. The editor is loaded in the
	browser only; a plain LaTeX input stands in until then and without
	JavaScript.
-->
<Field {label} {hint} {error} {labelHidden} class={className}>
	<MathControl bind:api bind:value {onchange} {disabled} {readonly} {placeholder} {keyboard} />
</Field>
