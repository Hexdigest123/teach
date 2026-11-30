<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';

	interface Props {
		/** Number of tasks in the session. */
		total: number;
		/** Number of tasks already answered. */
		done: number;
		/** What the bar measures, for assistive technology. */
		label: string;
		/**
		 * The colour of the filled segments. `check-ink` is for a bar that sits on the check colour
		 * itself, such as the header band of a check: the track and the outline follow the band.
		 */
		tone?: 'accent' | 'practice' | 'check' | 'course' | 'check-ink' | 'practice-ink';
		/** A CSS colour for the inside of an unfilled segment, when the bar sits on a colour of its own. */
		track?: string;
		/** A CSS colour for the outline of the segments, for the same case. */
		edge?: string;
	}

	let { total, done, label, tone = 'accent', track, edge }: Props = $props();

	const filled = $derived(Math.min(Math.max(done, 0), total));
	const segments = $derived(Array.from({ length: total }, (_, index) => index));
</script>

<!--
	@component
	One segment per task. Assistive technology hears "4 of 11".
-->
<div
	class="bar"
	role="progressbar"
	aria-label={label}
	aria-valuemin={0}
	aria-valuemax={total}
	aria-valuenow={filled}
	aria-valuetext={m.progress_of({ done: filled, total })}
	style:--fill="var(--{tone})"
	style:--track={track}
	style:--edge={edge}
>
	{#each segments as index (index)}
		<span class="segment" class:filled={index < filled}></span>
	{/each}
</div>

<style>
	.bar {
		display: flex;
		gap: 4px;
		height: 0.875rem;
	}

	.segment {
		position: relative;
		flex: 1 1 0;
		overflow: hidden;
		border-radius: 9999px;
		background-color: var(--track, var(--surface-sunken));
		/* The outline of a segment carries the bar; the fill only adds to it. */
		box-shadow: inset 0 0 0 2px var(--edge, var(--line-strong));
	}

	.segment::after {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: inherit;
		background-color: var(--fill);
		transform: scaleX(0);
		transform-origin: left center;
		/* The overshoot of the curve is the short spring. */
		transition: transform var(--motion-duration-progress) var(--motion-ease-spring);
	}

	.segment.filled::after {
		transform: scaleX(1);
	}

	:global([dir='rtl']) .segment::after {
		transform-origin: right center;
	}
</style>
