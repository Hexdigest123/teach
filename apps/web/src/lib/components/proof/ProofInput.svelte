<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import Field from '../Field.svelte';
	import Textarea from '../Textarea.svelte';

	interface Props {
		value?: string;
		error?: string | null;
		disabled?: boolean;
		readonly?: boolean;
		ref?: HTMLTextAreaElement | null;
		/** The label; defaults to the label of the proof input. */
		label?: string;
	}

	let {
		value = $bindable(''),
		error = null,
		disabled = false,
		readonly = false,
		ref = $bindable(null),
		label
	}: Props = $props();
</script>

<!--
	@component
	The input of a free-text proof: a text area that takes the proof as the person writes it, with
	formulas in $...$ and one step to a line. The text is the answer of record, character for
	character; nothing is tidied up, because the quotes of the assessment are checked against it.
-->
<Field label={label ?? m.proofs_answer_legend()} {error}>
	<Textarea
		bind:ref
		bind:value
		rows={readonly ? 6 : 14}
		{disabled}
		{readonly}
		maxlength={20000}
		spellcheck="false"
		autocomplete="off"
	/>
</Field>
