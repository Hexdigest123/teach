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
		<div class="bar">
			<ProgressBar {total} {done} label={m.study_progress_label()} tone="check" />
		</div>
		<p class="mode">
			<Icon name="shield" size="sm" />
			<span class="name">{m.study_mode_check()}</span>
			<span class="note">{m.study_mode_note()}</span>
			<span class="count">{m.progress_of({ done, total })}</span>
		</p>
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
		grid-template-columns: auto minmax(0, 1fr);
		grid-template-areas:
			'leave mode'
			'bar bar';
		align-items: center;
		gap: 0.75rem 1rem;
		max-width: 48rem;
		margin-inline: auto;
		padding: 0.75rem 1rem;
	}

	@media (min-width: 40rem) {
		.inner {
			grid-template-columns: auto minmax(8rem, 1fr) auto;
			grid-template-areas: 'leave bar mode';
		}
	}

	:global(.leave) {
		grid-area: leave;
	}

	.bar {
		grid-area: bar;
	}

	.mode {
		grid-area: mode;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 0.5rem;
		font-weight: 500;
		white-space: nowrap;
	}

	.name {
		font-weight: 800;
	}

	.count {
		font-variant-numeric: tabular-nums;
		font-weight: 900;
	}
</style>
