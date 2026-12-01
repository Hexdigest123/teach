<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import GameGlyph from './GameGlyph.svelte';
	import type { GlyphName } from './glyphs.ts';

	interface Props {
		/** The one sentence of the quest. */
		text: string;
		glyph: GlyphName;
		done: boolean;
		/** How far it is, for a quest that counts; the others are 0 or 1 of 1. */
		value?: number;
		target?: number;
		/** The XP it gives. */
		xp: number;
		class?: string;
	}

	let { text, glyph, done, value, target = 1, xp, class: className }: Props = $props();

	const count = $derived(Math.min(target, value ?? (done ? target : 0)));
	const fill = $derived(target === 0 ? 0 : count / target);
</script>

<!--
	@component
	A quest of the day: a round picture, one sentence, a bar and the XP it gives.
-->
<li class={['quest', className]} data-quest data-done={done || undefined}>
	<span class="picture" aria-hidden="true">
		<GameGlyph name={done ? 'check' : glyph} tone="xp" lit={!done} />
	</span>
	<div class="body">
		<p class="text">{text}</p>
		<div
			class="bar"
			role="meter"
			aria-label={text}
			aria-valuemin={0}
			aria-valuemax={target}
			aria-valuenow={count}
			aria-valuetext={m.game_quest_progress({ done: count, total: target })}
		>
			<span class="filled" style:width="{fill * 100}%"></span>
		</div>
		<p class="meta">
			<span>
				{done ? m.game_quest_done() : m.game_quest_progress({ done: count, total: target })}
			</span>
			<span class="reward">{m.game_quest_xp({ xp })}</span>
		</p>
	</div>
</li>

<style>
	.quest {
		display: flex;
		gap: 0.75rem;
		align-items: flex-start;
		list-style: none;
		border: 2px solid var(--line);
		border-block-end-width: 4px;
		border-radius: var(--radius-card);
		background: var(--surface-raised, transparent);
		padding: 1rem;
	}

	.quest[data-done] {
		border-color: var(--xp-text);
		background: var(--xp-tint);
	}

	.picture {
		display: grid;
		place-items: center;
		flex: none;
		width: 3rem;
		height: 3rem;
		border-radius: 999px;
		border: 2px solid var(--xp-deep);
		border-block-end-width: 4px;
		background: var(--xp-tint);
		font-size: 1.25rem;
	}

	.quest[data-done] .picture {
		border-color: var(--xp-text);
	}

	.body {
		display: grid;
		gap: 0.375rem;
		min-width: 0;
		flex: 1;
	}

	.text {
		margin: 0;
		font-weight: 700;
		overflow-wrap: anywhere;
	}

	.bar {
		height: 0.5rem;
		border-radius: 999px;
		background: var(--xp-tint);
		border: 1px solid var(--line-strong);
		overflow: hidden;
	}

	.filled {
		display: block;
		height: 100%;
		background: var(--xp-text);
		transition: width var(--motion-duration-progress, 0ms);
	}

	.meta {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		margin: 0;
		font-size: 0.875rem;
		color: var(--ink-muted);
	}

	.reward {
		color: var(--xp-text);
		font-weight: 800;
	}
</style>
