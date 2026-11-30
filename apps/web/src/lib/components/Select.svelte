<script lang="ts">
	import type { HTMLSelectAttributes } from 'svelte/elements';
	import Icon from './Icon.svelte';
	import { getFieldContext, joinIds } from './field-context.ts';
	import type { SelectGroup, SelectOption } from './types.ts';

	interface Props extends Omit<HTMLSelectAttributes, 'size' | 'multiple' | 'children' | 'value'> {
		value?: string | null;
		options: (SelectOption | SelectGroup)[];
		/** Dense is for review and admin screens; study screens use regular. */
		size?: 'regular' | 'dense';
		/** As wide as its longest option instead of the whole row, as in the header. */
		inline?: boolean;
		/** Overrides what the Field around it says. */
		invalid?: boolean;
		ref?: HTMLSelectElement | null;
	}

	let {
		options,
		size = 'regular',
		inline = false,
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
	The native select, drawn with the look of the controls: it keeps the list of
	the device, the keyboard and the typing-ahead, and the arrow is ours. Long
	lists, such as time zones, are groups of options.
-->
<span class="select" data-inline={inline || undefined}>
	<select
		bind:this={ref}
		bind:value
		id={id ?? field?.id}
		class={['ui-control', 'native', className]}
		data-size={size}
		aria-describedby={joinIds(describedby, field?.describedby)}
		aria-invalid={(invalid ?? field?.invalid) ? 'true' : undefined}
		{...rest}
	>
		{#each options as entry, index (index)}
			{#if 'options' in entry}
				<optgroup label={entry.label}>
					{#each entry.options as option (option.value)}
						<option value={option.value} lang={option.lang} disabled={option.disabled}>
							{option.label}
						</option>
					{/each}
				</optgroup>
			{:else}
				<option value={entry.value} lang={entry.lang} disabled={entry.disabled}>
					{entry.label}
				</option>
			{/if}
		{/each}
	</select>
	<span class="arrow" aria-hidden="true"><Icon name="chevron-down" /></span>
</span>

<style>
	.select {
		position: relative;
		display: block;
	}

	.select[data-inline] {
		display: inline-block;
	}

	.select[data-inline] .native {
		width: auto;
	}

	.native {
		appearance: none;
		padding-inline-end: 2.5rem;
		cursor: pointer;
		text-overflow: ellipsis;
	}

	.native:disabled {
		cursor: not-allowed;
	}

	/* The arrow is part of the control, so it takes no clicks of its own. */
	.arrow {
		position: absolute;
		inset-block: 0;
		inset-inline-end: 0.75rem;
		display: flex;
		align-items: center;
		color: var(--ink);
		pointer-events: none;
	}

	.native:disabled + .arrow {
		color: var(--ink-muted);
	}
</style>
