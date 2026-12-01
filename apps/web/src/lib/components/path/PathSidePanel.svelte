<script lang="ts">
	import { daysText, examDateText } from '#lib/courses/labels.ts';
	import { useGameShown } from '#lib/game-elements.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import Button from '../Button.svelte';
	import GameGlyph from '../game/GameGlyph.svelte';
	import Icon from '../Icon.svelte';

	interface Props {
		/** The streak of the learner; null when there is none to show. */
		streak: { days: number; litToday: boolean } | null;
		/** The exam of the course, as a day `YYYY-MM-DD` and the days until it. */
		exam: { date: string; daysRemaining: number } | null;
		/** Lessons of the path passed, of all of them. */
		progress: { done: number; total: number };
		/** The practice hub of the course. */
		practiceHref: string;
		/** Skills due for review. */
		dueCount: number;
		/** Panel: a column beside the path on a wide screen. Strip: one compact row over it. */
		variant?: 'panel' | 'strip';
		class?: string;
	}

	let {
		streak,
		exam,
		progress,
		practiceHref,
		dueCount,
		variant = 'panel',
		class: className
	}: Props = $props();

	const shown = useGameShown();

	const share = $derived(
		progress.total > 0 ? Math.min(1, Math.max(0, progress.done / progress.total)) : 0
	);
	const streakDays = $derived(
		streak === null
			? ''
			: streak.days === 1
				? m.game_streak_days_one()
				: m.game_streak_days_other({ days: streak.days })
	);
	const dueText = $derived(
		dueCount === 0
			? m.path_practice_none()
			: dueCount === 1
				? m.path_practice_due_one()
				: m.path_practice_due_other({ count: dueCount })
	);
</script>

<!--
	@component
	What goes beside the lesson path (12, "Home"): the streak, the countdown to the exam, how much
	of the path is passed, and the way to the practice hub with the number of skills due. As a
	panel it is a column that stays in view while the path scrolls; as a strip it is one compact
	row for a narrow screen. The page decides where it goes. The streak is part of the game layer
	and leaves with the setting at off.
-->
<section
	class={['side', className]}
	data-variant={variant}
	aria-label={m.path_panel_label()}
	data-path-side
>
	{#if streak !== null && shown()}
		<div class="item" data-item="streak">
			<span class="badge streak" data-lit={streak.litToday || undefined}>
				<GameGlyph name="flame" tone="streak" lit={streak.litToday} />
			</span>
			<span class="text">
				<span class="value">{streakDays}</span>
				<span class="caption">
					{streak.litToday ? m.path_streak_today() : m.path_streak_keep()}
				</span>
			</span>
		</div>
	{/if}

	{#if exam !== null}
		<div class="item" data-item="exam">
			<span class="badge"><Icon name="exam" /></span>
			<span class="text">
				<span class="value">{daysText(exam.daysRemaining)}</span>
				<span class="caption">{examDateText(exam.date, getLocale())}</span>
			</span>
		</div>
	{/if}

	<div class="item" data-item="progress">
		<span class="badge"><Icon name="course" /></span>
		<span class="text grow">
			<span class="value">
				{m.path_progress_value({ done: progress.done, total: progress.total })}
			</span>
			<span
				class="bar"
				role="progressbar"
				aria-label={m.path_progress_label()}
				aria-valuemin={0}
				aria-valuemax={progress.total}
				aria-valuenow={Math.min(progress.done, progress.total)}
				aria-valuetext={m.path_progress_value({ done: progress.done, total: progress.total })}
			>
				<span class="fill" style:inline-size={`${share * 100}%`}></span>
			</span>
		</span>
	</div>

	<div class="item" data-item="practice">
		<span class="text grow">
			<span class="value">{m.path_practice()}</span>
			<span class="caption">{dueText}</span>
		</span>
		<Button
			href={practiceHref}
			variant="secondary"
			size={variant === 'strip' ? 'dense' : 'regular'}
			icon="practice"
		>
			{m.path_practice_open()}
		</Button>
	</div>
</section>

<style>
	.side {
		display: grid;
		gap: 0.75rem;
	}

	.side[data-variant='panel'] {
		position: sticky;
		inset-block-start: 1rem;
		align-self: start;
	}

	.side[data-variant='strip'] {
		display: flex;
		flex-wrap: wrap;
		align-items: stretch;
		gap: 0.5rem;
	}

	.item {
		position: relative;
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.875rem 1rem;
		border: 2px solid var(--line);
		border-block-end-width: 4px;
		border-radius: var(--radius-card);
		background-color: var(--surface-raised);
	}

	.side[data-variant='strip'] .item {
		flex: 1 1 auto;
		gap: 0.5rem;
		padding: 0.5rem 0.75rem;
	}

	.side[data-variant='strip'] [data-item='progress'] {
		flex: 1 1 12rem;
	}

	.side[data-variant='strip'] [data-item='practice'] {
		flex: 1 1 16rem;
	}

	.badge {
		display: grid;
		flex: none;
		place-items: center;
		width: 2.5rem;
		height: 2.5rem;
		border-radius: 999px;
		background-color: var(--surface-sunken);
		color: var(--ink);
		font-size: 1.25rem;
	}

	.badge.streak[data-lit] {
		background-color: var(--streak-tint);
	}

	.side[data-variant='strip'] .badge {
		width: 2rem;
		height: 2rem;
		font-size: 1rem;
	}

	.text {
		display: grid;
		gap: 0.125rem;
		min-width: 0;
	}

	.grow {
		flex: 1;
	}

	.value {
		font-weight: 800;
		line-height: 1.3;
	}

	.caption {
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-weight: 500;
	}

	.side[data-variant='strip'] .caption {
		font-size: 0.8125rem;
	}

	/* The strip keeps the numbers; the words under the streak and the exam are for assistive technology. */
	.side[data-variant='strip'] :is([data-item='streak'], [data-item='exam']) .caption {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	.bar {
		display: block;
		height: 0.75rem;
		margin-block-start: 0.25rem;
		overflow: hidden;
		border: 2px solid var(--mastered-deep);
		border-radius: 999px;
		background-color: var(--surface-sunken);
	}

	.fill {
		display: block;
		height: 100%;
		border-radius: 999px;
		background-color: var(--mastered);
	}
</style>
