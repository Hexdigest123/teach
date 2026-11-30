<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import Button from '../Button.svelte';
	import Icon from '../Icon.svelte';
	import ProgressBar from '../ProgressBar.svelte';

	interface Props {
		total: number;
		/** Tasks with an answer, the one being checked included. */
		done: number;
		onleave: () => void;
	}

	let { total, done, onleave }: Props = $props();
</script>

<!--
	@component
	The header band of a check: the mode colour itself, the way out, the segmented progress and
	the mode in words and with an icon, so that nobody wonders which mode they are in.
-->
<header class="band">
	<div class="inner">
		<Button variant="quiet" icon="close" onclick={onleave} class="leave">{m.study_leave()}</Button>
		<p class="mode">
			<Icon name="shield" size="sm" />
			<span class="name">{m.study_mode_check()}</span>
			<span class="note">{m.study_mode_note()}</span>
		</p>
		<div class="bar">
			<ProgressBar {total} {done} label={m.study_progress_label()} tone="check-ink" />
		</div>
		<p class="count">{m.progress_of({ done, total })}</p>
	</div>
</header>

<style>
	.band {
		background-color: var(--check);
		color: var(--check-ink);
		border-bottom: 2px solid var(--check-deep);
	}

	.inner {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		grid-template-areas:
			'leave mode mode'
			'bar bar count';
		align-items: center;
		gap: 0.5rem 0.75rem;
		max-width: 48rem;
		margin-inline: auto;
		padding: 0.75rem 1rem;
	}

	@media (min-width: 40rem) {
		.inner {
			grid-template-areas:
				'leave mode mode'
				'bar bar count';
		}
	}

	/* The way out sits on the mode colour: its text is the dark ink of that colour, not the accent. */
	.inner :global(.leave[data-variant='quiet']) {
		grid-area: leave;
		color: var(--check-ink);
		justify-self: start;
	}

	.bar {
		grid-area: bar;
		/* The track and its outline on the band: light inside, dark ink around, and the fill is the ink. */
		--track: var(--check-tint);
		--edge: var(--check-ink);
	}

	.mode {
		grid-area: mode;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 0.5rem;
		min-width: 0;
		font-weight: 500;
	}

	.name {
		font-weight: 800;
	}

	.count {
		grid-area: count;
		font-variant-numeric: tabular-nums;
		font-weight: 900;
		white-space: nowrap;
	}
</style>
