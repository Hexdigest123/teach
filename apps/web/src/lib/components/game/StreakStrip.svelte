<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { StripState } from '#lib/server/game/view.ts';
	import GameGlyph from './GameGlyph.svelte';

	interface Props {
		/** The last days, oldest first, each as `YYYY-MM-DD` with what happened on it. */
		days: { day: string; state: StripState }[];
		/** What the strip is, for assistive technology. */
		label: string;
		class?: string;
	}

	let { days, label, class: className }: Props = $props();

	const stateLabel: Record<StripState, () => string> = {
		goal: () => m.game_strip_goal(),
		rest: () => m.game_strip_rest(),
		freeze: () => m.game_strip_freeze(),
		missed: () => m.game_strip_missed(),
		today: () => m.game_strip_today(),
		empty: () => m.game_strip_empty()
	};

	// The first letter of the weekday in the language of the page.
	const weekday = (day: string) =>
		new Intl.DateTimeFormat(getLocale(), { weekday: 'narrow', timeZone: 'UTC' }).format(
			new Date(`${day}T00:00:00Z`)
		);
	const longDay = (day: string) =>
		new Intl.DateTimeFormat(getLocale(), { weekday: 'long', timeZone: 'UTC' }).format(
			new Date(`${day}T00:00:00Z`)
		);
</script>

<!--
	@component
	The last seven days as circles: filled for a goal day, dashed for a rest day, blue for a day a
	freeze covered, empty for a missed day. No red, no comment on a missed day.
-->
<ol class={['strip', className]} aria-label={label} data-streak-strip>
	{#each days as entry (entry.day)}
		<li class="day" data-state={entry.state}>
			<span class="dot">
				{#if entry.state === 'goal'}
					<GameGlyph name="flame" tone="streak" />
				{:else if entry.state === 'freeze'}
					<GameGlyph name="flame" tone="streak" lit={false} edge="var(--accent-text)" />
				{/if}
			</span>
			<span class="letter" aria-hidden="true">{weekday(entry.day)}</span>
			<span class="sr-only">{longDay(entry.day)}: {stateLabel[entry.state]()}</span>
		</li>
	{/each}
</ol>

<style>
	.strip {
		display: flex;
		gap: 0.5rem;
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.day {
		display: grid;
		justify-items: center;
		gap: 0.25rem;
		min-width: 0;
		flex: 1;
		max-width: 3.25rem;
	}

	.dot {
		display: grid;
		place-items: center;
		width: 2.25rem;
		height: 2.25rem;
		border-radius: 999px;
		border: 2px solid var(--line);
		background: transparent;
		font-size: 1.125rem;
	}

	.day[data-state='goal'] .dot {
		border-color: var(--streak-deep);
		background: var(--streak-tint);
	}

	.day[data-state='rest'] .dot {
		border-style: dashed;
		border-color: var(--line-strong);
	}

	.day[data-state='freeze'] .dot {
		border-color: var(--accent-deep);
		background: var(--accent-tint);
	}

	.day[data-state='today'] .dot {
		border-color: var(--ink);
	}

	.letter {
		font-size: 0.875rem;
		color: var(--ink-muted);
	}

	.day[data-state='today'] .letter {
		color: var(--ink);
		font-weight: 800;
	}
</style>
