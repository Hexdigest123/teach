<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';
	import { getFieldContext, joinIds } from './field-context.ts';

	interface Props extends Omit<HTMLInputAttributes, 'size' | 'value'> {
		value?: string | number | null;
		/** Dense is for review and admin screens; study screens use regular. */
		size?: 'regular' | 'dense';
		/** Code: a one-time code, set large and spaced so that every digit can be checked. */
		variant?: 'text' | 'code';
		/** Overrides what the Field around it says. */
		invalid?: boolean;
		ref?: HTMLInputElement | null;
	}

	let {
		size = 'regular',
		variant = 'text',
		invalid,
		ref = $bindable(null),
		value = $bindable(),
		class: className,
		id,
		'aria-describedby': describedby,
		...rest
	}: Props = $props();

	const field = getFieldContext();
</script>

<!--
	@component
	A native text field with the look of the controls. Inside a Field it is
	labelled, described and marked invalid by it. Pass type, inputmode,
	autocomplete and the rest as on an input; they reach the element.
-->
<input
	bind:this={ref}
	bind:value
	id={id ?? field?.id}
	class={['ui-control', 'input', className]}
	data-size={size}
	data-variant={variant}
	aria-describedby={joinIds(describedby, field?.describedby)}
	aria-invalid={(invalid ?? field?.invalid) ? 'true' : undefined}
	{...rest}
/>

<style>
	.input[data-variant='code'] {
		font-family: var(--font-mono);
		font-size: var(--text-counter);
		letter-spacing: 0.4em;
		text-align: center;
	}
</style>
