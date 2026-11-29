<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { RoleColour } from '#lib/theme.ts';

	interface Props {
		/** Neutral, or the colour whose job matches what the chip says. */
		tone?: 'neutral' | 'course' | RoleColour;
		/** Solid uses the fill of the colour; otherwise its tint. */
		solid?: boolean;
		children: Snippet;
	}

	let { tone = 'neutral', solid = false, children }: Props = $props();
</script>

<!--
	@component
	A fully round label for a short word or a number. Numbers do not jump while counting.
-->
{#if tone === 'neutral'}
	<span class="chip">{@render children()}</span>
{:else}
	<span
		class="chip"
		style:--chip-fill={solid ? `var(--${tone})` : `var(--${tone}-tint)`}
		style:--chip-edge="var(--{tone}-deep)"
		style:--chip-label={solid ? `var(--${tone}-ink)` : `var(--${tone}-text)`}
	>
		{@render children()}
	</span>
{/if}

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
