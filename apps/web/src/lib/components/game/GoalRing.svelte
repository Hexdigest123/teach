<script lang="ts">
	interface Props {
		/** How far the tasks of the day's first session are answered, from 0 to 1. */
		progress: number;
		/** The goal is met: the ring is full. */
		done?: boolean;
		/** A rest day: nothing is due, and the ring is drawn dashed. */
		rest?: boolean;
		/** What the ring says for assistive technology. */
		label: string;
		size?: 'md' | 'lg';
		class?: string;
	}

	let {
		progress,
		done = false,
		rest = false,
		label,
		size = 'md',
		class: className
	}: Props = $props();

	const radius = 42;
	const circumference = 2 * Math.PI * radius;
	const fraction = $derived(done ? 1 : Math.min(Math.max(progress, 0), 1));
	const offset = $derived(circumference * (1 - fraction));
</script>

<!--
	@component
	The daily goal ring. It fills as the tasks of the day's first session are answered; full is
	the goal met; dashed is a rest day. A circle, drawn in the XP colours with a deep edge.
-->
<svg
	class={['goal-ring', className]}
	data-goal-ring
	data-size={size}
	data-rest={rest || undefined}
	data-done={done || undefined}
	viewBox="0 0 100 100"
	role="img"
	aria-label={label}
>
	<circle class="track" cx="50" cy="50" r={radius} />
	{#if rest}
		<circle class="dashed" cx="50" cy="50" r={radius} />
	{:else if fraction > 0}
		<circle
			class="edge"
			cx="50"
			cy="50"
			r={radius}
			stroke-dasharray={circumference}
			stroke-dashoffset={offset}
			transform="rotate(-90 50 50)"
		/>
		<circle
			class="fill"
			cx="50"
			cy="50"
			r={radius}
			stroke-dasharray={circumference}
			stroke-dashoffset={offset}
			transform="rotate(-90 50 50)"
		/>
	{/if}
	{#if done}
		<path class="tick" d="M34 51l11 11 21-23" />
	{/if}
</svg>

<style>
	.goal-ring {
		display: block;
		flex: none;
		width: 4.5rem;
		height: 4.5rem;
	}

	.goal-ring[data-size='lg'] {
		width: 6rem;
		height: 6rem;
	}

	circle {
		fill: none;
		stroke-linecap: round;
	}

	.track {
		stroke: var(--xp-tint);
		stroke-width: 10;
	}

	.edge {
		stroke: var(--xp-deep);
		stroke-width: 12;
		transition: stroke-dashoffset var(--motion-duration-progress, 0ms);
	}

	.fill {
		stroke: var(--xp);
		stroke-width: 8;
		transition: stroke-dashoffset var(--motion-duration-progress, 0ms);
	}

	.dashed {
		stroke: var(--xp-text);
		stroke-width: 4;
		stroke-dasharray: 3 9;
	}

	.tick {
		fill: none;
		stroke: var(--xp-text);
		stroke-width: 7;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
</style>
