<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';
	import { getFieldContext, joinIds } from './field-context.ts';

	interface Props extends Omit<HTMLInputAttributes, 'size' | 'value' | 'type'> {
		/** Dense is for review and admin screens; study screens use regular. */
		size?: 'regular' | 'dense';
		/** Overrides what the Field around it says. */
		invalid?: boolean;
		ref?: HTMLInputElement | null;
	}

	let {
		size = 'regular',
		invalid,
		ref = $bindable(null),
		class: className,
		id,
		'aria-describedby': describedby,
		...rest
	}: Props = $props();

	const field = getFieldContext();
</script>

<!--
	@component
	The native file picker with the look of the controls. It has no `value`: a browser lets a
	page read the chosen files and clear the choice, and nothing else. Read the files from the
	`change` event, or let the form that holds it send them. Inside a Field it is labelled,
	described and marked invalid by it.
-->
<input
	bind:this={ref}
	type="file"
	id={id ?? field?.id}
	class={['ui-control', 'file-input', className]}
	data-size={size}
	aria-describedby={joinIds(describedby, field?.describedby)}
	aria-invalid={(invalid ?? field?.invalid) ? 'true' : undefined}
	{...rest}
/>

<style>
	.file-input {
		cursor: pointer;
	}

	.file-input::file-selector-button {
		margin-inline-end: 0.75rem;
		padding: 0.25rem 0.75rem;
		border: 2px solid var(--line-strong);
		border-radius: var(--radius-control);
		background-color: var(--surface-sunken);
		color: var(--ink);
		font: inherit;
		font-weight: 500;
		cursor: pointer;
	}
</style>
