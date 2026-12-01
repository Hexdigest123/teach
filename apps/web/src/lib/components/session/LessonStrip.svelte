<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';

	interface Props {
		/** The round of a lesson of the lesson path; from round 2 on it serves the tasks still wrong. */
		round?: number | null;
		/** How many tasks this round serves. */
		count: number;
		/** A test-out: the mistakes so far and how many it allows. */
		testOut?: { mistakes: number; allowed: number } | null;
	}

	let { round = null, count, testOut = null }: Props = $props();

	/** From this round on, a task that keeps coming back may be one that is wrong itself. */
	const REPORT_HINT_ROUND = 3;

	const retry = $derived(round !== null && round > 1);
	const reportHint = $derived(round !== null && round >= REPORT_HINT_ROUND);
	/** The hearts of a test-out: one per mistake it takes to end it, a lost one per mistake made. */
	const hearts = $derived(
		testOut === null
			? []
			: Array.from({ length: testOut.allowed + 1 }, (_, i) => i >= testOut.mistakes)
	);
	const left = $derived(hearts.filter(Boolean).length);
</script>

<!--
	@component
	What a session of the lesson path says above its task: in a later round of a lesson, that the
	tasks answered wrong come back to be put right, and from the third round that a task which
	seems wrong can be reported (a reported task does not come back); in a test-out, the hearts
	left, one lost per mistake, the session ending when none is left.
-->
{#if retry || testOut !== null}
	<div class="strip">
		{#if retry}
			<p class="retry">
				<span class="title">{m.lesson_round_retry_title()}</span>
				<span class="note">
					{count === 1 ? m.lesson_round_retry_one() : m.lesson_round_retry_other({ count })}
				</span>
				{#if reportHint}
					<span class="note">{m.fix_lesson_report_hint({ action: m.flag_open() })}</span>
				{/if}
			</p>
		{/if}
		{#if testOut !== null}
			<p
				class="hearts"
				role="img"
				aria-label={m.lesson_hearts_label({ left, total: hearts.length })}
			>
				{#each hearts as full, i (i)}
					<svg
						viewBox="0 0 24 24"
						aria-hidden="true"
						focusable="false"
						data-full={full || undefined}
					>
						<path
							d="M12 20.5s-7.5-4.6-9.2-9.4C1.6 7.6 3.8 4.5 7.1 4.5c2 0 3.6 1.1 4.9 2.9 1.3-1.8 2.9-2.9 4.9-2.9 3.3 0 5.5 3.1 4.3 6.6-1.7 4.8-9.2 9.4-9.2 9.4z"
						/>
					</svg>
				{/each}
			</p>
		{/if}
	</div>
{/if}

<style>
	.strip {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem 1.5rem;
		margin-block-end: 1.5rem;
	}

	.retry {
		display: flex;
		flex-direction: column;
		gap: 0.125rem;
	}

	.title {
		font-weight: 700;
		font-size: var(--text-lead, 1.125rem);
	}

	.note {
		color: var(--ink-muted);
	}

	.hearts {
		display: flex;
		gap: 0.375rem;
		margin-inline-start: auto;
		color: var(--mode-deep, var(--ink));
	}

	svg {
		width: 1.75rem;
		height: 1.75rem;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linejoin: round;
	}

	svg[data-full] {
		fill: currentColor;
	}
</style>
