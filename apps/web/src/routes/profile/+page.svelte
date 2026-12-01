<script lang="ts">
	import { enhance } from '$app/forms';
	import { pageTitle } from '#lib/brand.ts';
	import Avatar from '#lib/components/Avatar.svelte';
	import BadgeGrid from '#lib/components/game/BadgeGrid.svelte';
	import GameGlyph from '#lib/components/game/GameGlyph.svelte';
	import QuestCard from '#lib/components/game/QuestCard.svelte';
	import StreakStrip from '#lib/components/game/StreakStrip.svelte';
	import XpCounter from '#lib/components/game/XpCounter.svelte';
	import Card from '#lib/components/Card.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Illustration from '#lib/components/mascot/Illustration.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import RadioGroup from '#lib/components/RadioGroup.svelte';
	import type { Notice } from '#lib/components/types.ts';
	import { questGlyph, questText, streakText } from '#lib/game-text.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const hydrated = useHydrated();
	const game = $derived(data.game);
	const options = $derived([
		{ value: 'full', label: m.game_mode_full() },
		{ value: 'calm', label: m.game_mode_calm() },
		{ value: 'off', label: m.game_mode_off() }
	]);
	const notice = $derived<Notice | null>(
		form?.problem ? { tone: 'error', text: m.game_problem_failed() } : null
	);

	let chosen = $state<string>();
	const mode = $derived(chosen ?? data.setting.mode);
	let formElement = $state<HTMLFormElement>();

	// One tap changes the setting: the form is sent as the choice is made. The control is disabled
	// until the page is interactive, as the other controls that need a script.
	function choose(value: string) {
		chosen = value;
		queueMicrotask(() => formElement?.requestSubmit());
	}
</script>

<svelte:head>
	<title>{pageTitle(m.game_profile_title())}</title>
</svelte:head>

<PageHeader title={m.game_profile_title()} />

<Card class="mt-6">
	<div class="flex items-center gap-4">
		<Avatar name={data.person.name} email={data.person.email} size="xl" />
		<div class="min-w-0">
			<p class="font-bold [overflow-wrap:anywhere]">
				{data.person.name === '' ? data.person.email : data.person.name}
			</p>
			{#if data.person.name !== ''}
				<p class="text-caption [overflow-wrap:anywhere] text-ink-muted">{data.person.email}</p>
			{/if}
		</div>
	</div>
	<Notices {notice} reveal class="mt-4" />
	<form
		method="POST"
		action="?/mode"
		bind:this={formElement}
		use:enhance={() =>
			async ({ update }) => {
				chosen = undefined;
				await update({ reset: false });
			}}
		class="mt-4"
	>
		<RadioGroup
			legend={m.game_profile_mode()}
			name="mode"
			layout="segments"
			{options}
			value={mode}
			disabled={!hydrated.current}
			onchange={choose}
		/>
	</form>
</Card>

{#if game === null}
	<EmptyState class="mt-6" title={m.game_profile_off()} text={m.game_profile_off_text()}>
		{#snippet illustration()}<Illustration kind="empty" />{/snippet}
	</EmptyState>
{:else}
	<section class="mt-6" aria-labelledby="streak-heading">
		<Card>
			<h2 id="streak-heading" class="text-heading">{m.game_streak_label()}</h2>
			<p class="mt-3 flex items-center gap-2 text-counter text-streak-text">
				<GameGlyph name="flame" tone="streak" lit={game.streak.litToday} />
				<span>{streakText(game.streak.days)}</span>
			</p>
			<StreakStrip class="mt-4" days={game.strip} label={m.game_profile_strip()} />
			<ul class="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-caption text-ink-muted">
				<li>{m.game_profile_streak_best({ days: game.streak.best })}</li>
				<li>{m.game_profile_freezes({ count: game.streak.freezes })}</li>
			</ul>
		</Card>
	</section>

	<section class="mt-6" aria-labelledby="xp-heading">
		<Card>
			<h2 id="xp-heading" class="text-heading">{m.game_profile_xp()}</h2>
			<div class="mt-3 flex flex-wrap gap-4">
				<div class="grid gap-1">
					<XpCounter value={game.xp.week} label={m.game_xp_week()} />
					<span class="text-caption text-ink-muted">{m.game_xp_week()}</span>
				</div>
				<div class="grid gap-1">
					<XpCounter value={game.xp.total} label={m.game_xp_total()} />
					<span class="text-caption text-ink-muted">{m.game_xp_total()}</span>
				</div>
			</div>
		</Card>
	</section>

	<section class="mt-6" aria-labelledby="quests-heading">
		<h2 id="quests-heading" class="text-heading">{m.game_profile_quests()}</h2>
		<ul class="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-3">
			{#each game.quests as quest (quest.id)}
				<QuestCard
					text={questText[quest.id]()}
					glyph={questGlyph[quest.id]}
					done={quest.done}
					xp={quest.xp}
				/>
			{/each}
			<QuestCard
				text={m.game_quest_weekly({ days: game.weekly.target })}
				glyph="week"
				done={game.weekly.done}
				value={game.weekly.days}
				target={game.weekly.target}
				xp={game.weekly.xp}
			/>
		</ul>
	</section>

	<section class="mt-8" aria-labelledby="badges-heading">
		<h2 id="badges-heading" class="text-heading">{m.game_profile_badges()}</h2>
		<BadgeGrid class="mt-4" badges={game.badges} rules={game.rules} label={m.game_badge_list()} />
	</section>
{/if}
