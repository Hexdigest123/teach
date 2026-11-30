<script lang="ts">
	import type { BadgeKind } from '@teach/core';
	import GameGlyph from './GameGlyph.svelte';
	import type { GlyphName } from './glyphs.ts';

	interface Props {
		kind: BadgeKind;
		/** The highest tier earned; 0 shows the dashed silhouette of a badge not earned yet. */
		tier: number;
		tierCount?: number;
		size?: 'md' | 'lg';
		class?: string;
	}

	let { kind, tier, tierCount = 1, size = 'md', class: className }: Props = $props();

	const glyphs: Record<BadgeKind, GlyphName> = {
		first_session: 'start',
		steady: 'flame',
		starting_point: 'target',
		mastered: 'star',
		long_way_back: 'return',
		mistake_fixed: 'repair',
		fresh_eyes: 'eye',
		well_calibrated: 'balance',
		dress_rehearsal: 'clock'
	};

	const earned = $derived(tier > 0);
	// Mastered is a hexagon, the others are circles.
	const hexagon = $derived(kind === 'mastered');
	const hexPoints = '50,4 90,27 90,73 50,96 10,73 10,27';
	const segments = $derived(Array.from({ length: Math.max(1, tierCount) }, (_, index) => index));
	// The ring of the tiers: one arc for each, drawn for the tiers that are earned.
	const radius = 46;
	const circumference = 2 * Math.PI * radius;
	const gap = $derived(tierCount > 1 ? 6 : 0);
	const arc = $derived(circumference / Math.max(1, tierCount) - gap);
</script>

<!--
	@component
	A badge as a medal: a circle, or a hexagon for mastered, with a picture inside and a ring
	for the tiers. A badge not earned is a dashed silhouette without the picture.
-->
<span class={['medal', className]} data-medal data-size={size} data-earned={earned || undefined}>
	<svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
		{#if earned}
			{#if hexagon}
				<polygon class="body" points={hexPoints} />
			{:else}
				<circle class="body" cx="50" cy="50" r="40" />
			{/if}
			{#each segments as index (index)}
				<circle
					class="tier"
					class:reached={index < tier}
					cx="50"
					cy="50"
					r={radius}
					stroke-dasharray="{arc} {circumference - arc}"
					transform="rotate({-90 + (360 / Math.max(1, tierCount)) * index} 50 50)"
				/>
			{/each}
		{:else if hexagon}
			<polygon class="silhouette" points={hexPoints} />
		{:else}
			<circle class="silhouette" cx="50" cy="50" r="40" />
		{/if}
	</svg>
	{#if earned}
		<span class="picture"><GameGlyph name={glyphs[kind]} tone="on-gold" lit={false} /></span>
	{/if}
</span>

<style>
	.medal {
		position: relative;
		display: inline-grid;
		place-items: center;
		flex: none;
		width: 4.5rem;
		height: 4.5rem;
	}

	.medal[data-size='lg'] {
		width: 6.5rem;
		height: 6.5rem;
	}

	svg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}

	.body {
		fill: var(--mastered);
		stroke: var(--mastered-deep);
		stroke-width: 4;
		stroke-linejoin: round;
	}

	.tier {
		fill: none;
		stroke: var(--line);
		stroke-width: 4;
		stroke-linecap: round;
	}

	.tier.reached {
		stroke: var(--mastered-deep);
	}

	.silhouette {
		fill: none;
		stroke: var(--line-strong);
		stroke-width: 3;
		stroke-dasharray: 5 6;
		stroke-linejoin: round;
	}

	.picture {
		position: relative;
		display: grid;
		font-size: 1.75rem;
		color: var(--mastered-ink);
	}

	.medal[data-size='lg'] .picture {
		font-size: 2.5rem;
	}
</style>
