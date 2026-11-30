<script lang="ts">
	import type { BadgeView } from '#lib/server/game/view.ts';
	import { formatDay } from '#lib/format.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import BadgeMedal from './BadgeMedal.svelte';

	interface Props {
		badges: BadgeView[];
		rules: {
			calibrationWindow: number;
			calibrationPercent: number;
			longWayBackDays: number;
			freshEyes: number;
		};
		/** What the grid is, for assistive technology. */
		label: string;
		class?: string;
	}

	let { badges, rules, label, class: className }: Props = $props();

	const name: Record<BadgeView['kind'], () => string> = {
		first_session: () => m.game_badge_first_session(),
		steady: () => m.game_badge_steady(),
		starting_point: () => m.game_badge_starting_point(),
		mastered: () => m.game_badge_mastered(),
		long_way_back: () => m.game_badge_long_way_back(),
		mistake_fixed: () => m.game_badge_mistake_fixed(),
		fresh_eyes: () => m.game_badge_fresh_eyes(),
		well_calibrated: () => m.game_badge_well_calibrated(),
		dress_rehearsal: () => m.game_badge_dress_rehearsal()
	};

	function rule(badge: BadgeView): string {
		switch (badge.kind) {
			case 'first_session':
				return m.game_rule_first_session();
			case 'steady':
				return m.game_rule_steady({ days: badge.value ?? 7 });
			case 'starting_point':
				return m.game_rule_starting_point();
			case 'mastered':
				return m.game_rule_mastered({ count: badge.value ?? 5 });
			case 'long_way_back':
				return m.game_rule_long_way_back({ days: rules.longWayBackDays });
			case 'mistake_fixed':
				return m.game_rule_mistake_fixed();
			case 'fresh_eyes':
				return m.game_rule_fresh_eyes({ count: rules.freshEyes });
			case 'well_calibrated':
				return m.game_rule_well_calibrated({
					count: rules.calibrationWindow,
					percent: rules.calibrationPercent
				});
			case 'dress_rehearsal':
				return m.game_rule_dress_rehearsal();
		}
	}
</script>

<!--
	@component
	The badges as a grid of medals. A badge not earned is a dashed silhouette with its rule written
	under it; an earned one shows the day it was earned, and the rule of the next tier when it has
	one.
-->
<ul class={['badges', className]} aria-label={label}>
	{#each badges as badge (badge.kind)}
		<li class="badge" data-earned={badge.tier > 0 || undefined}>
			<BadgeMedal kind={badge.kind} tier={badge.tier} tierCount={badge.tierCount} />
			<p class="name">{name[badge.kind]()}</p>
			{#if badge.tier > 0 && badge.awardedOn !== null}
				<p class="earned">
					{m.game_badge_earned({ date: formatDay(badge.awardedOn, getLocale(), 'UTC') })}
				</p>
			{/if}
			{#if badge.tier < badge.tierCount || badge.tier === 0}
				<p class="rule">{rule(badge)}</p>
			{:else if badge.tierCount > 1}
				<p class="rule">{m.game_badge_all_tiers()}</p>
			{/if}
		</li>
	{/each}
</ul>

<style>
	.badges {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr));
		gap: 1rem;
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.badge {
		display: grid;
		justify-items: center;
		align-content: start;
		gap: 0.25rem;
		text-align: center;
		min-width: 0;
	}

	.name {
		margin: 0.25rem 0 0;
		font-weight: 800;
	}

	.earned {
		margin: 0;
		font-size: 0.875rem;
		color: var(--mastered-text);
		font-weight: 700;
	}

	.rule {
		margin: 0;
		font-size: 0.875rem;
		color: var(--ink-muted);
		overflow-wrap: anywhere;
	}
</style>
