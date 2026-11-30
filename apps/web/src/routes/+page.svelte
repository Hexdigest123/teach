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
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const forecastOf = $derived(new Map(data.forecasts.map((f) => [f.courseId, f])));
	const game = $derived(data.game);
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
		<section class="mt-6 flex items-center gap-4" aria-label={m.game_counters_label()}>
			<Mascot expression={data.totals.dueCount > 0 ? 'encouraging' : 'happy'} size="lg" />
			<p class="text-heading">{greeting(data.totals)}</p>
		</section>

		<section class="mt-6 grid grid-cols-3 gap-2 sm:gap-4" aria-label={m.game_counters_label()}>
			<div class="grid justify-items-center gap-2 text-center">
				<GoalRing
					progress={game.goal.progress}
					done={game.goal.done}
					rest={game.goal.rest}
					label={ringLabel}
				/>
				<span class="text-caption text-ink-muted">{m.game_goal_label()}</span>
			</div>
			<div class="grid content-start justify-items-center gap-2 text-center">
				<span class="flex items-center gap-2 text-counter text-streak-text">
					<GameGlyph name="flame" tone="streak" lit={game.streak.litToday} />
					{#if game.streak.days > 0}<span>{game.streak.days}</span>{/if}
				</span>
				<span class="text-caption text-ink-muted">
					{game.streak.days > 0
						? `${m.game_streak_label()}: ${streakText(game.streak.days)}`
						: streakText(0)}
				</span>
			</div>
			<div class="grid content-start justify-items-center gap-2 text-center">
				<XpCounter value={game.xp.week} label={m.game_xp_week()} />
				<span class="text-caption text-ink-muted">{m.game_xp_week()}</span>
			</div>
		</section>
		<p class="mt-2 text-center">
			<Link href={resolve('/profile')} variant="standalone">{m.game_to_profile()}</Link>
		</p>
	{:else}
		<p class="mt-6 text-heading">{plainLine(data.totals)}</p>
	{/if}

	<ul class="mt-6 grid gap-4 sm:grid-cols-2" aria-label={m.courses_list_label()}>
		{#each data.courses as course (course.id)}
			{@const forecast = forecastOf.get(course.id)}
			<CourseCard {course}>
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
								<Button href={studyHref(course.id)} variant="secondary">
									{m.game_card_practise()}
								</Button>
							{/if}
						</div>
					{/if}
				{/snippet}
			</CourseCard>
		{/each}
	</ul>
	<div class="mt-4">
		<Link href={resolve('/courses')} variant="standalone">{m.courses_title()}</Link>
	</div>

	{#if game !== null && game.quests.length > 0}
		<section class="mt-8" aria-labelledby="quests-heading">
			<h2 id="quests-heading" class="text-heading">{m.game_quests_title()}</h2>
			<ul class="mt-3 grid gap-3 sm:grid-cols-3">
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
