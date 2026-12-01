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
	data-solid={solid || undefined}
	style:--chip-fill={coloured ? (solid ? `var(--${tone})` : `var(--${tone}-tint)`) : undefined}
	style:--chip-edge={coloured ? `var(--${tone}-deep)` : undefined}
	style:--chip-label={coloured ? (solid ? `var(--${tone}-ink)` : `var(--${tone}-text)`) : undefined}
	{...rest}
>
	{#if icon}<Icon name={icon} size="sm" />{/if}
	{@render children()}
</span>

<style>
	/*
	 * A label, not a control: a soft fill and a hairline of its edge colour, so that a row of
	 * them reads as quiet facts and not as a row of buttons. Solid ones keep a full edge.
	 */
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 0.3125rem;
		min-height: 1.5rem;
		padding: 0 0.625rem;
		border-radius: 9999px;
		background-color: var(--chip-fill, var(--surface-sunken));
		box-shadow: inset 0 0 0 1px
			color-mix(in oklab, var(--chip-edge, var(--line-strong)) 30%, transparent);
		color: var(--chip-label, var(--ink));
		font-size: 0.8125rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		line-height: 1.2;
		/*
		 * One line while it fits; a chip wider than the room it has wraps inside it instead of
		 * pushing the page sideways on a narrow screen (WCAG 1.4.10, reflow).
		 */
		max-width: 100%;
		padding-block: 0.125rem;
		overflow-wrap: anywhere;
	}

	.chip[data-solid] {
		box-shadow: inset 0 0 0 2px var(--chip-edge, var(--line-strong));
	}
</style>
