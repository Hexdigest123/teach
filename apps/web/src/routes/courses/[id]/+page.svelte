<script lang="ts">
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import GameGlyph from '#lib/components/game/GameGlyph.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Illustration from '#lib/components/mascot/Illustration.svelte';
	import Mascot from '#lib/components/mascot/Mascot.svelte';
	import { statusLabel } from '#lib/components/progress/labels.ts';
	import StatusNode from '#lib/components/progress/StatusNode.svelte';
	import { daysText, examDateText } from '#lib/courses/labels.ts';
	import { dueText, newSkillsText, nextText, streakText } from '#lib/game-text.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { learnerStatuses } from '@teach/core';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const locale = getLocale();
	const home = $derived(resolve('/courses/[id]', { id: data.course.id }));
	const processingHref = $derived(resolve('/courses/[id]/processing', { id: data.course.id }));
	const exam = $derived(data.courseExam);
	// The count of days is the big number while the exam is two days away or more; the last days,
	// and a passed exam, are said in words.
	const countdown = $derived(
		exam.date === null || exam.daysRemaining === null || exam.daysRemaining < 2
			? null
			: exam.daysRemaining
	);
	const started = $derived(data.progress.skillCount - data.progress.counts.unseen);
	const processingText = $derived.by(() => {
		const notice = data.processing;
		if (notice === null) return null;
		if (notice.kind === 'files') {
			return m.dashboard_processing_files({ done: notice.done, total: notice.total });
		}
		return notice.open === 1
			? m.dashboard_processing_steps_one()
			: m.dashboard_processing_steps_other({ count: notice.open });
	});
</script>

<svelte:head>
	<title>{pageTitle(data.course.title)}</title>
</svelte:head>

{#if processingText !== null}
	<a href={processingHref} class="processing mb-6">
		<Icon name="processing" size="sm" />
		<span class="grow">{processingText}</span>
		<Icon name="arrow-right" size="sm" />
	</a>
{/if}

{#if data.progress.skillCount === 0}
	<EmptyState title={m.courses_overview_learner_title()} text={m.courses_overview_learner_text()}>
		{#snippet illustration()}<Illustration kind="empty" />{/snippet}
	</EmptyState>
{:else}
	<div class="dashboard">
		<section class="next" aria-labelledby="next-heading">
			<div class="next-body">
				<h2 id="next-heading" class="text-heading">{m.dashboard_next_heading()}</h2>
				<ul class="next-lines">
					{#if data.next.dueCount > 0}
						<li>
							<Icon name="clock" size="sm" />{dueText(data.next.dueCount, data.next.dueMinutes)}
						</li>
					{:else}
						<li>
							<Icon name="check" size="sm" />{m.game_card_none()}
							{#if data.next.nextInDays !== null}
								<span class="text-ink-muted">{nextText(data.next.nextInDays)}</span>
							{/if}
						</li>
					{/if}
					{#if data.next.newSkills > 0}
						<li><Icon name="plus" size="sm" />{newSkillsText(data.next.newSkills)}</li>
					{/if}
				</ul>
				<div class="continue">
					<Button href={`${home}/study`} icon="practice" fullWidth>
						{data.progress.started ? m.dashboard_continue() : m.dashboard_start()}
					</Button>
				</div>
			</div>
			<div class="next-side">
				<span class="mascot">
					<Mascot expression={data.next.dueCount > 0 ? 'encouraging' : 'happy'} size="lg" />
				</span>
				{#if data.streak !== null}
					<p class="streak">
						<span class="flame">
							<GameGlyph name="flame" tone="streak" lit={data.streak.litToday} />
						</span>
						<span class="grid">
							<span class="streak-value">{data.streak.days}</span>
							<span class="streak-label">
								{data.streak.days > 0 ? m.game_streak_label() : streakText(0)}
							</span>
						</span>
					</p>
				{/if}
			</div>
		</section>

		<Card as="section" aria-labelledby="progress-heading" class="card progress-card">
			<h2 id="progress-heading" class="text-heading">{m.dashboard_to_progress()}</h2>
			<p class="mt-2 font-bold">
				{m.dashboard_skills_of({ count: started, total: data.progress.skillCount })}
			</p>
			<ul class="counts">
				{#each learnerStatuses as status (status)}
					<li>
						<StatusNode {status} size="sm" />
						<span class="grow">{statusLabel[status]()}</span>
						<span class="tabular-nums">{data.progress.counts[status]}</span>
					</li>
				{/each}
			</ul>
			<div class="actions">
				<Button href={`${home}/progress`} variant="secondary" size="dense" icon="forecast">
					{m.dashboard_to_progress()}
				</Button>
				<Button href={`${home}/skills`} variant="secondary" size="dense" icon="view-path">
					{m.dashboard_to_skills()}
				</Button>
			</div>
		</Card>

		<Card as="section" aria-labelledby="exam-heading" class="card">
			<h2 id="exam-heading" class="text-heading">{m.dashboard_exam_heading()}</h2>
			{#if exam.date !== null}
				{#if countdown !== null}
					<p class="countdown">
						<span class="count">{countdown}</span>
						<span class="unit">{m.courses_days_to_exam()}</span>
					</p>
				{/if}
				<p class="mt-3 flex items-center gap-2 font-bold">
					<Icon name="calendar" size="sm" />{examDateText(exam.date, locale)}
				</p>
				{#if countdown === null && exam.daysRemaining !== null}
					<p class="mt-1 text-ink-muted">{daysText(exam.daysRemaining)}</p>
				{/if}
			{:else}
				<p class="mt-2 text-ink-muted">{m.dashboard_exam_none()}</p>
				<div class="actions">
					<Button href={`${home}/settings`} variant="secondary" size="dense" icon="calendar">
						{m.dashboard_exam_set()}
					</Button>
				</div>
			{/if}
		</Card>

		<Card as="section" aria-labelledby="mock-heading" class="card">
			<h2 id="mock-heading" class="text-heading">{m.coursenav_mock()}</h2>
			<span class="mock-icon" aria-hidden="true"><Icon name="exam" /></span>
			<div class="actions">
				<Button href={`${home}/mock`} variant="secondary" size="dense" icon="exam">
					{m.dashboard_mock_action()}
				</Button>
			</div>
		</Card>
	</div>
{/if}

<style>
	/* One line while the course is processed, for the people who build it. */
	.processing {
		display: flex;
		align-items: center;
		gap: 0.625rem;
		min-height: 2.75rem;
		padding: 0.5rem 0.875rem;
		border: 2px solid var(--line);
		border-radius: var(--radius-control);
		background-color: var(--surface-raised);
		color: var(--ink);
		font-weight: 700;
	}

	.processing:hover {
		background-color: var(--surface-sunken);
	}

	/*
	 * One grid for the whole dashboard that adds columns as the screen grows: one on a phone; two
	 * on half a screen, with progress beside the exam and the mock exam; three on a laptop, under
	 * the card of what comes next; five on a wide screen, everything in one row.
	 */
	.dashboard {
		display: grid;
		gap: 1.5rem;
		align-items: stretch;
	}

	.next {
		grid-column: 1 / -1;
	}

	@media (min-width: 40rem) {
		.dashboard {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.dashboard :global(.progress-card) {
			grid-row: span 2;
		}
	}

	@media (min-width: 64rem) {
		.dashboard {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}

		.dashboard :global(.progress-card) {
			grid-row: auto;
		}
	}

	@media (min-width: 100rem) {
		.dashboard {
			grid-template-columns: repeat(5, minmax(0, 1fr));
		}

		.next {
			grid-column: span 2;
		}
	}

	/* What comes next, with the main action of the course: a card in the colour of the course. */
	.next {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1.5rem;
		padding: 1.5rem;
		border: 2px solid var(--course-deep);
		border-block-end-width: 5px;
		border-radius: var(--radius-sheet);
		background-color: var(--course-tint);
	}

	.next-body {
		display: grid;
		gap: 0.75rem;
		min-width: 0;
	}

	.next-lines {
		display: grid;
		gap: 0.375rem;
		font-size: 1.0625rem;
		font-weight: 700;
	}

	.next-lines li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}

	.continue {
		width: min(100%, 22rem);
		margin-block-start: 0.5rem;
	}

	.continue :global(a) {
		min-height: 3.5rem;
		font-size: 1.125rem;
	}

	.next-side {
		display: flex;
		flex: none;
		align-items: center;
		gap: 1.25rem;
	}

	.streak {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.flame {
		display: grid;
		place-items: center;
		width: 3rem;
		height: 3rem;
		border-radius: 50%;
		background-color: var(--streak-tint);
	}

	.flame :global(svg) {
		width: 1.75rem;
		height: 1.75rem;
	}

	.streak-value {
		font-size: var(--text-counter);
		font-weight: 900;
		line-height: 1;
	}

	.streak-label {
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-weight: 700;
	}

	.dashboard :global(.card) {
		display: flex;
		flex-direction: column;
	}

	.counts {
		display: grid;
		gap: 0.25rem;
		margin-block-start: 0.75rem;
		font-size: var(--text-caption);
		font-weight: 700;
	}

	.counts li {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-block-start: auto;
		padding-block-start: 1rem;
	}

	.countdown {
		display: flex;
		align-items: baseline;
		gap: 0.5rem;
		margin-block-start: 0.75rem;
	}

	.count {
		color: var(--course-text);
		font-size: 2.75rem;
		font-weight: 900;
		font-variant-numeric: tabular-nums;
		line-height: 1;
	}

	.unit {
		color: var(--ink-muted);
		font-weight: 700;
	}

	.mock-icon {
		display: grid;
		place-items: center;
		width: 3.5rem;
		height: 3.5rem;
		margin-block-start: 0.75rem;
		border-radius: 50%;
		background-color: var(--course-tint);
		color: var(--course-text);
	}

	@media (max-width: 40rem) {
		.next {
			flex-direction: column;
			align-items: stretch;
			padding: 1.25rem;
		}

		.mascot {
			display: none;
		}

		.continue {
			width: 100%;
		}
	}
</style>
