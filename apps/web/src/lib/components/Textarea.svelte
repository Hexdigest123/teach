<script lang="ts">
	import type { HTMLTextareaAttributes } from 'svelte/elements';
	import { getFieldContext, joinIds } from './field-context.ts';

	interface Props extends HTMLTextareaAttributes {
		/** Overrides what the Field around it says. */
		invalid?: boolean;
		ref?: HTMLTextAreaElement | null;
	}

	let {
		invalid,
		ref = $bindable(null),
		value = $bindable(),
		class: className,
		id,
		'aria-describedby': describedby,
		rows = 4,
		...rest
	}: Props = $props();

	const field = getFieldContext();
</script>

<!--
	@component
	A native text area with the look of the controls, for text of more than one
	line. Inside a Field it is labelled, described and marked invalid by it.
-->
<textarea
	bind:this={ref}
	bind:value
	id={id ?? field?.id}
	class={['ui-control', 'textarea', className]}
	{rows}
	aria-describedby={joinIds(describedby, field?.describedby)}
	aria-invalid={(invalid ?? field?.invalid) ? 'true' : undefined}
	{...rest}></textarea>

<style>
	.textarea {
		padding-block: 0.625rem;
		resize: vertical;
	}
</style>
