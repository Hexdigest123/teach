<script lang="ts">
	import type { LearnerStatus } from '@teach/core';

	interface Props {
		status: LearnerStatus;
		/** The skill's last check was right but unsure: a notch with an exclamation mark. */
		fragile?: boolean;
		/** 0 to 1: how far the wait for the next check has run. Drawn on a consolidating node. */
		progress?: number | null;
	}

	let { status, fragile = false, progress = null }: Props = $props();

	// The shapes live in a 48 by 48 box around (24, 24).
	const RING = 2 * Math.PI * 21;
	const filled = $derived(progress === null ? 0 : Math.min(1, Math.max(0, progress)));
	// A hexagon with its point up, for the medal.
	const hexagon = '24,3 42,13.5 42,34.5 24,45 6,34.5 6,13.5';
	// A five-point star around the middle.
	const star =
		'24,13 26.9,20.2 34.6,20.7 28.7,25.7 30.6,33.2 24,29 17.4,33.2 19.3,25.7 13.4,20.7 21.1,20.2';
</script>

<!--
	@component
	The node of a skill status, drawn as SVG shapes (09, "Status is drawn the same way on
	every skill view"). Shape and word carry the meaning; the colour only helps. It uses the
	accent and neutral tokens, and gold for the mastered medal alone: never a verdict colour,
	never the colour of the streak or of XP. Put it inside an svg with a 48 by 48 view box.
-->
{#if status === 'unseen'}
	<circle class="dashed outline" cx="24" cy="24" r="19" />
{:else if status === 'provisional'}
	<circle class="outline" cx="24" cy="24" r="19" />
	<path class="disc" d="M24 8 A16 16 0 0 0 24 40 Z" />
{:else if status === 'learning'}
	<circle class="disc" cx="24" cy="24" r="20" />
	<path class="pencil" d="M17 31 L18.2 26.6 L29 15.8 L33.2 20 L22.4 30.8 Z M27.2 17.6 L31.4 21.8" />
{:else if status === 'consolidating'}
	<circle class="disc" cx="24" cy="24" r="15" />
	<circle class="track" cx="24" cy="24" r="21" />
	<circle
		class="arc"
		cx="24"
		cy="24"
		r="21"
		stroke-dasharray="{RING * filled} {RING}"
		transform="rotate(-90 24 24)"
	/>
{:else}
	<polygon class="medal" points={hexagon} />
	<polygon class="star" points={star} />
{/if}
{#if fragile}
	<circle class="notch" cx="39" cy="9" r="8" />
	<path class="bang" d="M39 5 V10 M39 12.4 V12.6" />
{/if}

<style>
	.outline {
		fill: var(--surface-raised);
		stroke: var(--ink-muted);
		stroke-width: 3;
	}

	.dashed {
		stroke-dasharray: 5 4;
	}

	.disc {
		fill: var(--accent);
		stroke: var(--accent-deep);
		stroke-width: 2;
	}

	.pencil {
		fill: var(--accent-ink);
		stroke: var(--accent-ink);
		stroke-width: 1.6;
		stroke-linejoin: round;
	}

	.track {
		fill: none;
		stroke: var(--line);
		stroke-width: 4;
	}

	.arc {
		fill: none;
		stroke: var(--accent-deep);
		stroke-width: 4;
		stroke-linecap: round;
	}

	.medal {
		fill: var(--mastered);
		stroke: var(--mastered-deep);
		stroke-width: 2.5;
		stroke-linejoin: round;
	}

	.star {
		fill: var(--mastered-ink);
		stroke: var(--mastered-ink);
		stroke-width: 1.2;
		stroke-linejoin: round;
	}

	.notch {
		fill: var(--surface-raised);
		stroke: var(--ink);
		stroke-width: 2;
	}

	.bang {
		fill: none;
		stroke: var(--ink);
		stroke-width: 2.4;
		stroke-linecap: round;
	}
</style>
