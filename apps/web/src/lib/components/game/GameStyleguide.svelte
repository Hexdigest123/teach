<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import BadgeGrid from './BadgeGrid.svelte';
	import BadgeMedal from './BadgeMedal.svelte';
	import GameGlyph from './GameGlyph.svelte';
	import GoalRing from './GoalRing.svelte';
	import QuestCard from './QuestCard.svelte';
	import StreakStrip from './StreakStrip.svelte';
	import XpCounter from './XpCounter.svelte';

	const strip = [
		{ day: '2026-03-02', state: 'empty' },
		{ day: '2026-03-03', state: 'goal' },
		{ day: '2026-03-04', state: 'goal' },
		{ day: '2026-03-05', state: 'freeze' },
		{ day: '2026-03-06', state: 'rest' },
		{ day: '2026-03-07', state: 'missed' },
		{ day: '2026-03-08', state: 'today' }
	] as const;

	const badges = [
		{ kind: 'first_session', tier: 1, tierCount: 1, value: null, awardedOn: '2026-03-03' },
		{ kind: 'steady', tier: 2, tierCount: 3, value: 100, awardedOn: '2026-03-08' },
		{ kind: 'mastered', tier: 1, tierCount: 4, value: 10, awardedOn: '2026-03-05' },
		{ kind: 'starting_point', tier: 0, tierCount: 1, value: null, awardedOn: null },
		{ kind: 'fresh_eyes', tier: 0, tierCount: 1, value: null, awardedOn: null }
	] as const;
</script>

<!--
	@component
	The game layer on the styleguide: the goal ring, the streak strip, the counters, quests and
	badges. The test over the styleguide reads this section: no verdict colour may appear in it.
-->
<section aria-labelledby="game-sg-heading" class="mt-12" data-sg-game>
	<h2 id="game-sg-heading" class="text-heading">{m.game_sg_heading()}</h2>

	<h3 class="mt-6 font-bold">{m.game_sg_ring()}</h3>
	<div class="mt-3 flex flex-wrap items-center gap-6">
		<GoalRing progress={0.5} label={m.game_sg_ring_progress()} />
		<GoalRing progress={1} done label={m.game_sg_ring_done()} />
		<GoalRing progress={0} rest label={m.game_sg_ring_rest()} />
	</div>

	<h3 class="mt-6 font-bold">{m.game_sg_strip()}</h3>
	<StreakStrip class="mt-3 max-w-sm" days={[...strip]} label={m.game_sg_strip()} />

	<h3 class="mt-6 font-bold">{m.game_sg_counters()}</h3>
	<div class="mt-3 flex flex-wrap items-center gap-4">
		<XpCounter value={340} label={m.game_xp_week()} />
		<span class="flex items-center gap-2 text-counter text-streak-text">
			<GameGlyph name="flame" tone="streak" />7
		</span>
		<span class="flex items-center gap-2 text-counter text-streak-text">
			<GameGlyph name="flame" tone="streak" lit={false} />0
		</span>
	</div>

	<h3 class="mt-6 font-bold">{m.game_sg_quests()}</h3>
	<ul class="mt-3 grid max-w-xl gap-3 sm:grid-cols-2">
		<QuestCard text={m.game_quest_finish_session()} glyph="session" done={false} xp={20} />
		<QuestCard text={m.game_quest_meet_new()} glyph="seed" done xp={20} />
		<QuestCard
			text={m.game_quest_weekly({ days: 5 })}
			glyph="week"
			done={false}
			value={3}
			target={5}
			xp={50}
		/>
	</ul>

	<h3 class="mt-6 font-bold">{m.game_sg_badges()}</h3>
	<div class="mt-3 flex flex-wrap items-end gap-4">
		<BadgeMedal kind="steady" tier={2} tierCount={3} size="lg" />
		<BadgeMedal kind="mastered" tier={4} tierCount={4} size="lg" />
		<BadgeMedal kind="fresh_eyes" tier={0} size="lg" />
	</div>
	<BadgeGrid
		class="mt-4"
		badges={[...badges]}
		rules={{ calibrationWindow: 30, calibrationPercent: 10, longWayBackDays: 14, freshEyes: 10 }}
		label={m.game_sg_badges()}
	/>
</section>
