<script lang="ts">
	import { resolve } from '$app/paths';
	import { onDestroy, onMount, untrack } from 'svelte';
	import { questText, questGlyph } from '#lib/game-text.ts';
	import { useSound } from '#lib/game-elements.ts';
	import { effectsFor } from '#lib/motion/play.ts';
	import { motionDuration, prefersReducedMotion } from '#lib/motion/index.ts';
	import { animates, motionLevel, shows, type MotionLevel } from '#lib/motion/level.ts';
	import { noopEffects, type Effect, type Effects } from '#lib/motion/effects.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { SessionSummary } from '#lib/summary/types.ts';
	import Button from '../Button.svelte';
	import Card from '../Card.svelte';
	import Dialog from '../Dialog.svelte';
	import Disclosure from '../Disclosure.svelte';
	import BadgeMedal from '../game/BadgeMedal.svelte';
	import GameGlyph from '../game/GameGlyph.svelte';
	import GoalRing from '../game/GoalRing.svelte';
	import XpCounter from '../game/XpCounter.svelte';
	import Icon from '../Icon.svelte';
	import Mascot from '../mascot/Mascot.svelte';
	import PageHeader from '../PageHeader.svelte';
	import { CelebrationQueue, type Queued } from './queue.ts';
	import StatusShape from './StatusShape.svelte';
	import {
		badgeText,
		lessonText,
		lineText,
		returnText,
		statusText,
		xpKindText
	} from './summary-text.ts';

	type Done = Extract<SessionSummary, { state: 'done' }>;

	interface Props {
		summary: Done;
		/** Replaces the effects, which is how a test keeps the whole of it deterministic. */
		effects?: Effects;
		/** Overrides the reading of the reduced-motion preference. */
		reducedMotion?: boolean;
	}

	let { summary, effects: injected, reducedMotion: forcedReduced }: Props = $props();

	const game = $derived(summary.game);
	const sound = useSound();

	// Everything starts in its final state, which is what the server sends and what calm, reduced
	// motion and a test see. Only the full level resets the numbers and counts them up.
	// The page keys this component by the session, so the summary it starts with is the one it keeps.
	const first = untrack(() => summary);
	let ring = $state(1);
	let xpShown = $state(first.game?.xp.earned ?? 0);
	let streakShown = $state(first.game?.streak.days ?? 0);
	let level = $state<MotionLevel>('state');
	let current = $state<Queued | null>(null);
	let announced = $state('');

	let hero = $state<HTMLElement>();
	let flame = $state<HTMLElement>();
	let cardMark = $state<HTMLElement>();

	const queue = new CelebrationQueue({
		mode: first.mode,
		onchange: (q) => (current = q.peek())
	});
	let fx: Effects = noopEffects;
	let running: Effect[] = [];

	const isCard = (item: Queued | null): item is Queued =>
		item !== null && ['lesson', 'mastered', 'streak', 'quest', 'badge'].includes(item.kind);

	function fill(reduced: boolean) {
		level = motionLevel(summary.mode, reduced);
		queue.reset({ mode: summary.mode, reducedMotion: reduced });
		if (!game) return;
		queue.push({ kind: 'session', key: summary.sessionId });
		const lesson = summary.lesson;
		if (lesson && (lesson.outcome === 'passed' || lesson.outcome === 'test-out-passed')) {
			queue.push({
				kind: 'lesson',
				key: summary.sessionId,
				detail: { name: lesson.nodeLabel, outcome: lesson.outcome }
			});
		}
		for (const skill of summary.moved) {
			if (skill.to === 'mastered') {
				queue.push({ kind: 'mastered', key: skill.skillId, detail: { name: skill.name } });
			} else if (skill.to === 'consolidating') {
				queue.push({ kind: 'consolidating', key: skill.skillId });
			}
		}
		if (game.streak.milestone !== null) {
			queue.push({
				kind: 'streak',
				key: String(game.streak.milestone),
				detail: { days: game.streak.milestone }
			});
		}
		for (const quest of game.quests) {
			queue.push({ kind: 'quest', key: quest.id, detail: { id: quest.id, xp: quest.xp } });
		}
		for (const badge of game.badges) {
			queue.push({
				kind: 'badge',
				key: `${badge.kind}:${badge.tier}`,
				detail: { kind: badge.kind, tier: badge.tier }
			});
		}
	}

	/** The large celebration of the session: the ring completes, the flame ticks, the XP counts up, a short burst. */
	async function play() {
		if (!game || !animates(level)) return;
		const ringTime = motionDuration('progress') || 400;
		const countTime = motionDuration('count') || 600;
		const burstTime = Math.min(motionDuration('burst') || 1200, 1200);
		ring = 0;
		xpShown = 0;
		if (game.streak.ticked) streakShown = Math.max(0, game.streak.days - 1);
		running = [
			fx.countUp({ from: 0, to: 100, duration: ringTime, onUpdate: (v) => (ring = v / 100) }),
			fx.countUp({
				from: 0,
				to: game.xp.earned,
				duration: countTime,
				onUpdate: (v) => (xpShown = v)
			})
		];
		if (hero) {
			running.push(
				fx.burst(hero, {
					duration: burstTime,
					count: 18,
					colours: ['var(--xp)', 'var(--streak)', 'var(--mastered)']
				})
			);
		}
		const skip = () => running.forEach((effect) => effect.skip());
		addEventListener('keydown', skip, { once: true });
		await Promise.all(running.map((effect) => effect.finished));
		removeEventListener('keydown', skip);
		if (game.streak.ticked) {
			streakShown = game.streak.days;
			if (flame) await fx.flame(flame, { flickers: 3 }).finished;
		}
		ring = 1;
		xpShown = game.xp.earned;
		running = [];
	}

	onMount(async () => {
		const reduced = forcedReduced ?? prefersReducedMotion();
		fill(reduced);
		fx = injected ?? (await effectsFor(level));
		if (game) {
			announced = [
				m.summary_announce({ xp: game.xp.earned }),
				game.streak.ticked ? m.summary_announce_streak({ days: game.streak.days }) : ''
			]
				.filter(Boolean)
				.join(' ');
			if (game.xp.earned > 0 || game.goal.fresh) sound.play('finished');
		}
		await play();
		queue.release();
	});

	// The events that are played in place and have no card of their own pass at once.
	$effect(() => {
		if (current !== null && !isCard(current)) queue.next();
	});

	// Open while a card is in front; closing it by hand is what moves on to the next.
	let cardOpen = $derived(isCard(current));

	// A card that just opened: the badge gets its sound, the streak its flame, a mastered skill its burst.
	$effect(() => {
		const item = current;
		if (!isCard(item) || !item.animate) {
			if (isCard(item) && item.kind === 'badge') sound.play('badge');
			return;
		}
		if (item.kind === 'badge') sound.play('badge');
		const target = cardMark;
		if (!target) return;
		if (item.kind === 'streak') void fx.flame(target, { flickers: 3 });
		if (item.kind === 'mastered') {
			void fx.burst(target, {
				duration: Math.min(motionDuration('burst') || 1200, 1200),
				count: 12,
				colours: ['var(--mastered)', 'var(--xp)']
			});
		}
	});

	function advance() {
		queue.next();
	}

	// Nothing that was queued is shown on another page: leaving the page ends the component.
	onDestroy(() => {
		running.forEach((effect) => effect.skip());
		queue.clear();
	});

	const cardTitle = $derived.by(() => {
		switch (current?.kind) {
			case 'lesson':
				return current.detail?.outcome === 'test-out-passed'
					? m.lesson_card_test_out()
					: m.lesson_card_passed();
			case 'mastered':
				return m.summary_card_mastered();
			case 'streak':
				return m.summary_card_streak({ days: Number(current.detail?.days ?? 0) });
			case 'quest':
				return m.summary_card_quest();
			case 'badge':
				return m.summary_card_badge();
			default:
				return '';
		}
	});

	const questId = $derived(String(current?.detail?.id ?? ''));
	const questLabel = $derived.by(() => {
		if (questId === 'weekly') {
			const weekly = game?.quests.find((quest) => quest.id === 'weekly');
			return m.game_quest_weekly({ days: weekly?.target ?? 5 });
		}
		return questText[questId as keyof typeof questText]?.() ?? '';
	});
</script>

<!--
	@component
	The session summary (09, "Session summary"): where celebration happens, so that nothing
	interrupts the tasks. The mascot with one fixed line, the goal ring, the streak and the XP, what
	moved, what comes back when, then the quests, milestones and badges one at a time. With the game
	elements off it is the plain line, what moved and what comes back, and nothing else. No accuracy
	and no score.
-->
<div class="summary">
	<PageHeader level={2} title={m.summary_title()} />

	<div class="sr-only" role="status" aria-live="polite">{announced}</div>

	{#if summary.lesson}
		<Card as="section" class="lesson" aria-labelledby="summary-lesson">
			<p id="summary-lesson" class="lesson-line" data-outcome={summary.lesson.outcome}>
				{lessonText(summary.lesson)}
			</p>
		</Card>
	{/if}

	<Card as="section" class="hero" aria-labelledby="summary-hero">
		<div class="hero-body" bind:this={hero} data-level={level}>
			{#if game && shows(level)}
				<Mascot expression="happy" size="lg" setting={summary.mode} />
				<p id="summary-hero" class="line">{lineText(summary.taskCount)}</p>
				<div class="counters">
					<div class="counter">
						<GoalRing progress={ring} done={ring >= 1} label={m.summary_goal_met()} size="lg" />
						<span class="caption">{m.summary_goal()}</span>
					</div>
					<div class="counter">
						<span class="flame" bind:this={flame}>
							<GameGlyph name="flame" tone="streak" lit />
						</span>
						<span class="figure" data-streak>
							{streakShown === 1
								? m.game_streak_days_one()
								: m.game_streak_days_other({ days: streakShown })}
						</span>
					</div>
					<div class="counter">
						<XpCounter value={xpShown} label={m.summary_xp_earned({ xp: game.xp.earned })} />
					</div>
				</div>
				<p class="total">{m.summary_xp_total({ total: game.xp.total })}</p>
				{#if game.xp.parts.length > 0}
					<Disclosure summary={m.summary_xp_parts()}>
						<ul class="parts">
							{#each game.xp.parts as part (part.kind)}
								<li>
									<span>{xpKindText[part.kind]()}</span>
									<span class="amount">+{part.xp}</span>
								</li>
							{/each}
						</ul>
					</Disclosure>
				{/if}
			{:else}
				<p id="summary-hero" class="line">{m.game_session_line({ minutes: summary.minutes })}</p>
			{/if}
		</div>
	</Card>

	<Card as="section" aria-labelledby="summary-moved">
		<h2 id="summary-moved" class="heading">{m.summary_moved_title()}</h2>
		{#if summary.moved.length === 0}
			<p class="empty">{m.summary_moved_empty()}</p>
		{:else}
			<ul class="moved">
				{#each summary.moved as skill (skill.skillId)}
					<li data-new={skill.to === 'mastered' || undefined}>
						<span class="skill">{skill.name}</span>
						<span
							class="change"
							role="img"
							aria-label={m.summary_moved_change({
								name: skill.name,
								from: statusText[skill.from](),
								to: statusText[skill.to]()
							})}
						>
							<StatusShape status={skill.from} />
							<Icon name="chevron-right" size="sm" />
							<StatusShape status={skill.to} />
							<span class="status" data-status={skill.to}>{statusText[skill.to]()}</span>
						</span>
					</li>
				{/each}
			</ul>
		{/if}
	</Card>

	<Card as="section" aria-labelledby="summary-returns">
		<h2 id="summary-returns" class="heading">{m.summary_returns_title()}</h2>
		{#if summary.returns.length === 0}
			<p class="empty">{m.summary_returns_empty()}</p>
		{:else}
			<ul class="returns">
				{#each summary.returns as day (day.date)}
					<li>{returnText(day)}</li>
				{/each}
			</ul>
		{/if}
	</Card>

	<div class="actions">
		{#if summary.returnTo === 'course'}
			<Button href={resolve('/courses/[id]', { id: summary.course.id })}>
				{m.lesson_summary_back()}
			</Button>
		{:else if summary.returnTo === 'practice'}
			<Button href={resolve('/courses/[id]/practice', { id: summary.course.id })}>
				{m.fix_summary_back_practice()}
			</Button>
		{:else}
			<Button href={resolve('/')}>{m.summary_done()}</Button>
		{/if}
		{#if summary.keepGoing}
			<Button variant="secondary" href={resolve('/courses/[id]/study', { id: summary.course.id })}>
				{m.summary_keep_going()}
			</Button>
		{/if}
	</div>
</div>

<Dialog bind:open={cardOpen} title={cardTitle} size="regular" onclose={advance}>
	{#snippet actions()}
		<Button size="regular" onclick={() => (cardOpen = false)}>
			{queue.size > 1 ? m.summary_card_next() : m.summary_card_close()}
		</Button>
	{/snippet}
	{#if current}
		<div class="card" data-kind={current.kind}>
			<span class="mark" bind:this={cardMark}>
				{#if current.kind === 'lesson'}
					<GameGlyph name="star" tone="xp" lit class="big" />
				{:else if current.kind === 'mastered'}
					<StatusShape status="mastered" size="lg" />
				{:else if current.kind === 'streak'}
					<GameGlyph name="flame" tone="streak" lit class="big" />
				{:else if current.kind === 'quest'}
					<GameGlyph
						name={questId === 'weekly'
							? 'week'
							: (questGlyph[questId as keyof typeof questGlyph] ?? 'star')}
						tone="xp"
						lit
						class="big"
					/>
				{:else if current.kind === 'badge'}
					<BadgeMedal
						kind={current.detail?.kind as never}
						tier={Number(current.detail?.tier ?? 1)}
						size="lg"
					/>
				{/if}
			</span>
			{#if current.kind === 'mastered' || current.kind === 'lesson'}
				<p class="name">{String(current.detail?.name ?? '')}</p>
			{:else if current.kind === 'quest'}
				<p class="name">{questLabel}</p>
				<p class="detail">{m.summary_card_quest_xp({ xp: Number(current.detail?.xp ?? 0) })}</p>
			{:else if current.kind === 'badge'}
				<p class="name">{badgeText[current.detail?.kind as keyof typeof badgeText]()}</p>
				<p class="detail">
					{m.summary_card_badge_tier({ tier: Number(current.detail?.tier ?? 1) })}
				</p>
			{/if}
		</div>
	{/if}
</Dialog>

<style>
	.summary {
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
		max-width: 40rem;
		margin-inline: auto;
	}

	.lesson-line {
		font-size: var(--text-lead, 1.125rem);
		font-weight: 700;
		text-align: center;
	}

	.hero-body {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 1rem;
		text-align: center;
	}

	.line {
		font-size: var(--text-lead, 1.125rem);
		font-weight: 700;
	}

	.counters {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: center;
		gap: 1rem 1.75rem;
	}

	.counter {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.375rem;
		min-width: 5rem;
	}

	.caption,
	.total {
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}

	.flame {
		display: inline-flex;
		width: 3rem;
		height: 3rem;
	}

	.flame :global(svg) {
		width: 100%;
		height: 100%;
	}

	.figure {
		color: var(--streak-text);
		font-weight: 800;
		font-variant-numeric: tabular-nums;
	}

	.parts {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		min-width: min(18rem, 100%);
		text-align: start;
	}

	.parts li {
		display: flex;
		justify-content: space-between;
		gap: 1rem;
	}

	.amount {
		font-weight: 800;
		font-variant-numeric: tabular-nums;
	}

	.heading {
		margin-bottom: 0.75rem;
		font-size: var(--text-heading, 1.25rem);
		font-weight: 800;
	}

	.empty {
		color: var(--ink-muted);
	}

	.moved,
	.returns {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.moved li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1rem;
	}

	.skill {
		font-weight: 700;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.change {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
	}

	.status {
		margin-inline-start: 0.25rem;
		font-weight: 700;
	}

	.status[data-status='mastered'] {
		color: var(--mastered-text);
	}

	.returns li {
		font-weight: 700;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
	}

	.card {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.75rem;
		text-align: center;
	}

	.mark {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 5rem;
		min-height: 5rem;
	}

	.mark :global(.big) {
		width: 4rem;
		height: 4rem;
	}

	.name {
		font-size: var(--text-lead, 1.125rem);
		font-weight: 800;
	}

	.detail {
		color: var(--ink-muted);
		font-weight: 700;
	}
</style>
