<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import Button from '../Button.svelte';
	import Icon from '../Icon.svelte';
	import XpCounter from '../game/XpCounter.svelte';
	import ProgressBar from '../ProgressBar.svelte';

	interface Props {
		total: number;
		/** Tasks with an answer, the one being checked included. */
		done: number;
		onleave: () => void;
		/** The mode in words and colour: check is violet and has no help, practice is teal and has a tutor. */
		mode?: 'check' | 'practice';
		/** The XP of this session so far; the counter that the chip of a verdict flies to. Absent at the setting off. */
		xp?: number | null;
	}

	let { total, done, onleave, mode = 'check', xp = null }: Props = $props();
</script>

<!--
	@component
	The header band of a check: the mode colour itself, the way out, the segmented progress and
	the mode in words and with an icon, so that nobody wonders which mode they are in.
-->
<header class="band" data-mode={mode}>
	<div class="inner">
		<Button variant="quiet" icon="close" onclick={onleave} class="leave">{m.study_leave()}</Button>
		<p class="mode">
			<Icon name={mode === 'practice' ? 'practice' : 'shield'} size="sm" />
			<span class="name">
				{mode === 'practice' ? m.practice_mode_name() : m.study_mode_check()}
			</span>
			<span class="note">
				{mode === 'practice' ? m.practice_mode_note() : m.study_mode_note()}
			</span>
		</p>
		<div class="bar">
			<ProgressBar
				{total}
				{done}
				label={mode === 'practice' ? m.practice_progress_label() : m.study_progress_label()}
				tone={mode === 'practice' ? 'practice-ink' : 'check-ink'}
				track="var(--mode)"
				edge="var(--mode-ink)"
			/>
		</div>
		<p class="count">
			{#if xp !== null}<XpCounter value={xp} label={m.summary_xp_earned({ xp })} />{/if}
			<span>{m.progress_of({ done, total })}</span>
		</p>
	</div>
</header>

<style>
	.band {
		--mode: var(--check);
		--mode-ink: var(--check-ink);
		--mode-deep: var(--check-deep);
		background-color: var(--mode);
		color: var(--mode-ink);
		border-bottom: 2px solid var(--mode-deep);
	}

	.band[data-mode='practice'] {
		--mode: var(--practice);
		--mode-ink: var(--practice-ink);
		--mode-deep: var(--practice-deep);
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

	.band[data-mode='practice'] .inner {
		max-width: none;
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
		color: var(--mode-ink);
		justify-self: start;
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
		min-width: 0;
		font-weight: 500;
	}

	.name {
		font-weight: 800;
	}

	.count {
		grid-area: count;
		display: flex;
		align-items: center;
		gap: 0.75rem;
		margin: 0;
		font-variant-numeric: tabular-nums;
		font-weight: 900;
		white-space: nowrap;
	}
</style>
