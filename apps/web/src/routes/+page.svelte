<script lang="ts">
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import CourseCard from '#lib/components/CourseCard.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import GameGlyph from '#lib/components/game/GameGlyph.svelte';
	import GoalRing from '#lib/components/game/GoalRing.svelte';
	import QuestCard from '#lib/components/game/QuestCard.svelte';
	import XpCounter from '#lib/components/game/XpCounter.svelte';
	import Link from '#lib/components/Link.svelte';
	import Illustration from '#lib/components/mascot/Illustration.svelte';
	import Mascot from '#lib/components/mascot/Mascot.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import {
		dueText,
		greeting,
		newSkillsText,
		nextText,
		plainLine,
		questGlyph,
		questText,
		streakText
	} from '#lib/game-text.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const forecastOf = $derived(new Map(data.forecasts.map((f) => [f.courseId, f])));
	const game = $derived(data.game);
	const percent = new Intl.NumberFormat(getLocale(), {
		style: 'percent',
		maximumFractionDigits: 0
	});
	const ringLabel = $derived(
		game === null
			? ''
			: game.goal.done
				? m.game_goal_ring_done()
				: game.goal.rest
					? m.game_goal_ring_rest()
					: m.game_goal_ring_progress({ percent: Math.round(game.goal.progress * 100) })
	);

	// The study screen belongs to the course; the address is the course's own plus /study.
	const studyHref = (id: string) => `${resolve('/courses/[id]', { id })}/study`;
</script>

<svelte:head>
	<title>{pageTitle(m.today_title())}</title>
</svelte:head>

<PageHeader title={m.today_title()} />
{#if data.courses.length === 0}
	<EmptyState class="mt-6" title={m.today_empty()} text={m.game_today_empty_text()}>
		{#snippet illustration()}<Illustration kind="empty" />{/snippet}
		{#snippet action()}
			<Button href={resolve('/courses/new')} icon="plus">{m.courses_new()}</Button>
		{/snippet}
	</EmptyState>
{:else}
	{#if game !== null}
		<section class="hero" aria-label={m.game_counters_label()}>
			<div class="greeting">
				<Mascot
					expression={data.totals.dueCount > 0 ? 'encouraging' : 'happy'}
					size="lg"
					animated
				/>
				<p class="bubble">{greeting(data.totals)}</p>
			</div>

			<div class="side">
				<ul class="stats">
					<li class="stat">
						<GoalRing
							progress={game.goal.progress}
							done={game.goal.done}
							rest={game.goal.rest}
							label={ringLabel}
						/>
						<span class="stat-text">
							<span class="stat-value" data-word={game.goal.rest || undefined}>
								{game.goal.rest ? m.game_goal_ring_rest() : percent.format(game.goal.progress)}
							</span>
							<span class="stat-label">{m.game_goal_label()}</span>
						</span>
					</li>
					<li class="stat" data-tone="streak">
						<span class="disc">
							<GameGlyph name="flame" tone="streak" lit={game.streak.litToday} />
						</span>
						<span class="stat-text">
							<span class="stat-value">{game.streak.days}</span>
							<span class="stat-label">
								{game.streak.days > 0 ? m.game_streak_label() : streakText(0)}
							</span>
						</span>
					</li>
					<li class="stat" data-tone="xp">
						<XpCounter value={game.xp.week} label={m.game_xp_week()} size="lg" />
						<span class="stat-label">{m.game_xp_week()}</span>
					</li>
				</ul>
				<Link href={resolve('/profile')} iconEnd="arrow-right">{m.game_to_profile()}</Link>
			</div>
		</section>
	{:else}
		<p class="plain">{plainLine(data.totals)}</p>
	{/if}

	<section class="mt-10" aria-labelledby="courses-heading">
		<div class="section-head">
			<h2 id="courses-heading" class="text-heading">{m.today_courses_heading()}</h2>
			<Button href={resolve('/courses')} variant="secondary" size="dense" iconEnd="arrow-right">
				{m.courses_back()}
			</Button>
		</div>
		<ul class="mt-4 grid gap-5 sm:grid-cols-2" aria-label={m.courses_list_label()}>
			{#each data.courses as course (course.id)}
				{@const forecast = forecastOf.get(course.id)}
				<CourseCard {course} headingLevel={3}>
					{#snippet footer()}
						{#if forecast && course.status === 'active'}
							<div class="grid justify-items-start gap-2">
								{#if forecast.dueCount > 0}
									<Button
										href={studyHref(course.id)}
										size="dense"
										variant={course.id === data.primaryCourseId ? 'primary' : 'secondary'}
										icon="practice"
									>
										{dueText(forecast.dueCount, forecast.dueMinutes)}
									</Button>
								{:else}
									<p class="text-caption font-bold">{m.game_card_none()}</p>
									{#if forecast.nextInDays !== null}
										<p class="text-caption text-ink-muted">{nextText(forecast.nextInDays)}</p>
									{/if}
								{/if}
								{#if forecast.newSkills > 0}
									<Button href={studyHref(course.id)} size="dense" variant="secondary" icon="plus">
										{newSkillsText(forecast.newSkills)}
									</Button>
								{/if}
								{#if forecast.dueCount === 0 && forecast.newSkills === 0}
									<Button href={studyHref(course.id)} size="dense" variant="secondary">
										{m.game_card_practise()}
									</Button>
								{/if}
							</div>
						{/if}
					{/snippet}
				</CourseCard>
			{/each}
		</ul>
	</section>

	{#if game !== null && game.quests.length > 0}
		<section class="mt-10" aria-labelledby="quests-heading">
			<h2 id="quests-heading" class="text-heading">{m.game_quests_title()}</h2>
			<ul class="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-3">
				{#each game.quests as quest (quest.id)}
					<QuestCard
						text={questText[quest.id]()}
						glyph={questGlyph[quest.id]}
						done={quest.done}
						xp={quest.xp}
					/>
				{/each}
			</ul>
		</section>
	{/if}
{/if}

<style>
	/*
	 * The day at a glance: the mascot says the forecast in a speech bubble, and the three
	 * counters of the game stand beside it as tiles. One card, on the wash of the page.
	 */
	.hero {
		display: grid;
		gap: 1.5rem;
		margin-block-start: 1.5rem;
		padding: 1.5rem;
		border: 2px solid var(--line);
		border-block-end-width: 5px;
		border-radius: var(--radius-sheet);
		background-color: var(--surface-raised);
	}

	@media (min-width: 56rem) {
		.hero {
			grid-template-columns: minmax(0, 1fr) auto;
			align-items: center;
			padding: 1.75rem 2rem;
		}
	}

	.greeting {
		display: flex;
		align-items: center;
		gap: 1.25rem;
		min-width: 0;
	}

	.hero .greeting :global(.mascot) {
		width: 7.5rem;
	}

	/* The bubble points at the mascot with a tail drawn from the same border. */
	.bubble {
		position: relative;
		padding: 1rem 1.25rem;
		border: 2px solid var(--line);
		border-block-end-width: 4px;
		border-radius: var(--radius-card);
		background-color: var(--surface-raised);
		color: var(--ink);
		font-size: var(--text-heading);
		font-weight: 800;
		line-height: var(--text-heading--line-height);
	}

	.bubble::before,
	.bubble::after {
		content: '';
		position: absolute;
		top: 50%;
		border-style: solid;
		border-color: transparent;
		transform: translateY(-50%);
	}

	.bubble::before {
		left: -0.875rem;
		border-width: 0.625rem 0.875rem 0.625rem 0;
		border-right-color: var(--line);
	}

	.bubble::after {
		left: -0.5625rem;
		border-width: 0.5rem 0.625rem 0.5rem 0;
		border-right-color: var(--surface-raised);
	}

	.side {
		display: grid;
		justify-items: end;
		gap: 0.5rem;
	}

	.stats {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.75rem;
		width: 100%;
	}

	@media (min-width: 56rem) {
		.stats {
			grid-template-columns: repeat(3, 9.5rem);
		}
	}

	.stat {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.5rem;
		padding: 0.875rem 0.5rem;
		border: 2px solid var(--line);
		border-block-end-width: 4px;
		border-radius: var(--radius-card);
		text-align: center;
	}

	.stat[data-tone='streak'] {
		border-color: var(--streak);
		border-block-end-color: var(--streak-deep);
	}

	.stat[data-tone='xp'] {
		border-color: var(--xp);
		border-block-end-color: var(--xp-deep);
	}

	.disc {
		display: grid;
		place-items: center;
		width: 4rem;
		height: 4rem;
		border-radius: 50%;
		background-color: var(--streak-tint);
	}

	.disc :global(svg) {
		width: 2.25rem;
		height: 2.25rem;
	}

	.stat-text {
		display: grid;
		gap: 0.125rem;
	}

	.stat-value {
		font-size: var(--text-counter);
		font-weight: 900;
		font-variant-numeric: tabular-nums;
		line-height: 1.1;
	}

	/* A word in place of a number, such as "Rest day", is set smaller so that it stays on one line. */
	.stat-value[data-word] {
		font-size: var(--text-task);
	}

	.stat[data-tone='streak'] .stat-value {
		color: var(--streak-text);
	}

	.stat-label {
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-weight: 700;
		line-height: 1.25;
	}

	@media (max-width: 30rem) {
		.greeting {
			flex-direction: column;
			align-items: stretch;
		}

		.hero .greeting :global(.mascot) {
			align-self: center;
			width: 6rem;
		}

		.bubble::before,
		.bubble::after {
			display: none;
		}
	}

	.plain {
		margin-block-start: 1.5rem;
		font-size: var(--text-heading);
		font-weight: 700;
	}

	.section-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
	}
</style>
