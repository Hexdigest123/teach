<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import Icon from './Icon.svelte';
	import type { IconName } from './icons.ts';
	import type { RoleColour } from '#lib/theme.ts';

	interface Props extends HTMLAttributes<HTMLSpanElement> {
		/** Neutral, or the colour whose job matches what the chip says. */
		tone?: 'neutral' | 'course' | RoleColour;
		/** Solid uses the fill of the colour; otherwise its tint. */
		solid?: boolean;
		/** An icon before the text: a shape that says it too, so that the colour does not carry it alone. */
		icon?: IconName;
		children: Snippet;
	}

	let {
		tone = 'neutral',
		solid = false,
		icon,
		class: className,
		children,
		...rest
	}: Props = $props();

	const coloured = $derived(tone !== 'neutral');
</script>

<!--
	@component
	A fully round label for a short word or a number. Numbers do not jump while counting.
-->
<span
	class={['chip', className]}
	style:--chip-fill={coloured ? (solid ? `var(--${tone})` : `var(--${tone}-tint)`) : undefined}
	style:--chip-edge={coloured ? `var(--${tone}-deep)` : undefined}
	style:--chip-label={coloured ? (solid ? `var(--${tone}-ink)` : `var(--${tone}-text)`) : undefined}
	{...rest}
>
	{#if icon}<Icon name={icon} size="sm" />{/if}
	{@render children()}
</span>

<style>
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		min-height: 1.75rem;
		padding: 0 0.75rem;
		border: 2px solid var(--chip-edge, var(--line-strong));
		border-radius: 9999px;
		background-color: var(--chip-fill, var(--surface-raised));
		color: var(--chip-label, var(--ink));
		font-size: 0.875rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		line-height: 1.2;
		white-space: nowrap;
	}
</style>
