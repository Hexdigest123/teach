<script lang="ts">
	import type { PathNodeKind } from '@teach/core';
	import { useGameElements } from '#lib/game-elements.ts';
	import { m } from '#lib/paraglide/messages.js';
	import GameGlyph from '../game/GameGlyph.svelte';
	import type { GlyphName } from '../game/glyphs.ts';
	import { actionWord, nodeName } from './labels.ts';
	import PathStartBubble from './PathStartBubble.svelte';
	import type { PathNodeView } from './types.ts';

	interface Props {
		node: PathNodeView;
		/** The url of the action that starts a lesson; a passed or the current node posts to it. */
		action: string;
		/** Celebrate this node, as a chest that has just been opened. */
		highlight?: boolean;
		class?: string;
	}

	let { node, action, highlight = false, class: className }: Props = $props();

	const mode = useGameElements();

	const kindGlyph: Record<PathNodeKind, GlyphName> = {
		intro: 'book',
		practice: 'star',
		check: 'flag',
		chest: 'chest',
		review: 'dumbbell'
	};

	const glyph = $derived.by((): GlyphName => {
		if (node.state === 'locked') return 'lock';
		if (node.state === 'done') return node.kind === 'chest' ? 'chest-open' : 'check';
		return kindGlyph[node.kind];
	});
	const name = $derived(nodeName(node));
	const startable = $derived(node.state === 'done' || node.state === 'current');
	// Movement belongs to the game layer: the ring pulses and the bubble bobs only at full.
	const moving = $derived(mode() === 'full');
	const hint = $derived(
		node.state === 'locked'
			? m.path_locked_hint()
			: node.state === 'preparing'
				? m.path_preparing_hint()
				: null
	);
</script>

{#snippet face()}
	<span class="face">
		<GameGlyph name={glyph} lit={false} edge="currentColor" class="mark" />
	</span>
	{#if node.kind === 'practice' && node.lesson !== null}
		<span class="pip" aria-hidden="true" data-lesson={node.lesson}></span>
	{/if}
{/snippet}

<!--
	@component
	One lesson of the lesson path, as a round coin with a thick lower edge. A passed lesson is gold
	with a check and can be played again; the current one is in the course colour, larger, with a
	ring and a bubble that says what pressing it does; a locked one is grey with a padlock; one in
	preparation is a dashed outline. Passed and current nodes are buttons of a form that posts
	`kind=node` and the key of the node. The others are not buttons: their name says why, and a
	pointer over them shows the reason. Every node is named "<kind>: <label>, <state>".
-->
<div
	class={['node', className]}
	data-kind={node.kind}
	data-state={node.state}
	data-highlight={highlight || undefined}
	data-moving={moving || undefined}
>
	{#if startable}
		<form method="POST" {action}>
			<input type="hidden" name="kind" value="node" />
			<input type="hidden" name="node" value={node.key} />
			<button type="submit" class="coin" aria-label={name} data-node-key={node.key}>
				{#if node.state === 'current'}
					<PathStartBubble class="bubble" text={actionWord(node.kind)} animated={moving} />
				{/if}
				{@render face()}
			</button>
		</form>
	{:else}
		<span class="coin" role="img" aria-label={name} data-node-key={node.key}>
			{@render face()}
			{#if hint}<span class="tip" aria-hidden="true">{hint}</span>{/if}
		</span>
	{/if}
</div>

<style>
	.node {
		--size: 4.5rem;
		--fill: var(--surface-sunken);
		--edge: var(--line-strong);
		--mark: var(--ink-muted);
		--lift: 0.375rem;
		display: grid;
		place-items: center;
	}

	form {
		display: contents;
	}

	.coin {
		position: relative;
		display: grid;
		place-items: center;
		width: var(--size);
		height: var(--size);
		padding: 0;
		border: 3px solid var(--edge);
		border-radius: 50%;
		background-color: var(--fill);
		color: var(--mark);
		font: inherit;
		/* The coin stands on its lower edge, as the controls do, with a rim of light on top. */
		box-shadow:
			0 var(--lift) 0 var(--edge),
			inset 0 0.25rem 0 color-mix(in oklab, white 35%, transparent),
			inset 0 -0.3125rem 0 color-mix(in oklab, var(--edge) 28%, transparent);
		translate: 0 calc(var(--lift) * -0.5);
		transition:
			translate var(--motion-duration-press) var(--motion-ease-out),
			box-shadow var(--motion-duration-press) var(--motion-ease-out);
	}

	button.coin {
		cursor: pointer;
	}

	button.coin:hover {
		filter: brightness(1.04);
	}

	/* Pressed, the coin sinks onto its edge. */
	button.coin:active {
		translate: 0 calc(var(--lift) * 0.5);
		box-shadow:
			0 0 0 var(--edge),
			inset 0 0.25rem 0 color-mix(in oklab, white 35%, transparent),
			inset 0 -0.3125rem 0 color-mix(in oklab, var(--edge) 28%, transparent);
	}

	button.coin:focus-visible {
		outline: 3px solid var(--focus);
		outline-offset: calc(var(--lift) + 3px);
	}

	.face {
		display: grid;
		place-items: center;
		font-size: calc(var(--size) * 0.36);
	}

	.face :global(.mark) {
		stroke-width: 2.25;
	}

	/*
		The number of a practice lesson, on a small disc at the lower right of the coin. It is drawn
		as generated content so that the visible text of the button stays the word of its bubble,
		which ends its name (label in name); the name says the number already.
	*/
	.pip::before {
		content: attr(data-lesson);
	}

	.pip {
		position: absolute;
		inset-inline-end: -0.25rem;
		inset-block-end: -0.25rem;
		display: grid;
		place-items: center;
		min-width: 1.5rem;
		height: 1.5rem;
		border: 2px solid var(--edge);
		border-radius: 999px;
		background-color: var(--surface-raised);
		color: var(--ink);
		font-size: 0.8125rem;
		font-weight: 800;
		line-height: 1;
	}

	.node[data-state='done'] {
		--fill: var(--mastered);
		--edge: var(--mastered-deep);
		--mark: var(--mastered-ink);
	}

	.node[data-state='current'] {
		--size: 5.25rem;
		--fill: var(--course);
		--edge: var(--course-deep);
		--mark: var(--course-ink);
		--lift: 0.5rem;
	}

	.node[data-state='preparing'] .coin {
		border-style: dashed;
		background-color: var(--surface);
		box-shadow: none;
		translate: none;
	}

	.node[data-state='locked'] .coin {
		box-shadow:
			0 var(--lift) 0 var(--edge),
			inset 0 -0.3125rem 0 color-mix(in oklab, var(--edge) 20%, transparent);
	}

	/* The bubble stands over the coin and points at it. */
	.coin :global(.bubble) {
		position: absolute;
		inset-block-end: calc(100% + 1.125rem);
		inset-inline-start: 50%;
		translate: -50% 0;
	}

	/* The ring around the current node; it breathes outwards at full, and stands still otherwise. */
	.node[data-state='current'] .coin::before {
		content: '';
		position: absolute;
		inset: -0.625rem;
		inset-block-end: calc(-0.625rem - var(--lift));
		border: 0.25rem solid var(--course);
		border-radius: 50%;
		pointer-events: none;
	}

	.node[data-state='current'][data-moving] .coin::before {
		animation: pulse 2s var(--motion-ease-out) infinite;
	}

	@keyframes pulse {
		0% {
			scale: 1;
			opacity: 1;
		}
		70%,
		100% {
			scale: 1.18;
			opacity: 0;
		}
	}

	/* A node that is celebrated, as a chest just opened: a gold halo, and a burst at full. */
	.node[data-highlight] .coin::after {
		content: '';
		position: absolute;
		inset: -0.75rem;
		inset-block-end: calc(-0.75rem - var(--lift));
		border-radius: 50%;
		box-shadow: 0 0 0 0.5rem var(--mastered-tint);
		pointer-events: none;
	}

	.node[data-highlight][data-moving] .coin::after {
		animation: burst var(--motion-duration-burst) var(--motion-ease-out) 3;
	}

	@keyframes burst {
		0% {
			box-shadow: 0 0 0 0 var(--mastered);
		}
		100% {
			box-shadow: 0 0 0 1.5rem transparent;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.node[data-moving] .coin::before,
		.node[data-moving] .coin::after {
			animation: none;
		}
	}

	:global([data-motion='reduced']) .node[data-moving] .coin::before,
	:global([data-motion='reduced']) .node[data-moving] .coin::after {
		animation: none;
	}

	/* Why a locked or preparing node cannot be started, shown to a pointer over it. */
	.tip {
		position: absolute;
		inset-block-end: calc(100% + 0.75rem);
		inset-inline-start: 50%;
		z-index: 2;
		display: none;
		width: max-content;
		max-width: 13rem;
		padding: 0.375rem 0.625rem;
		border-radius: var(--radius-control);
		background-color: var(--ink);
		color: var(--surface);
		font-size: var(--text-caption);
		font-weight: 600;
		line-height: 1.35;
		text-align: center;
		translate: -50% 0;
	}

	.coin:hover .tip {
		display: block;
	}
</style>
