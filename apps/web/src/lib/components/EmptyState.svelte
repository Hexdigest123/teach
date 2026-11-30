<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from './Icon.svelte';
	import type { IconName } from './icons.ts';

	interface Props {
		/** What belongs here, or what was not found. */
		title: string;
		/** A sentence that says what the person can do. */
		text?: string;
		/** A plain icon, until there is an illustration. */
		icon?: IconName;
		/** The illustration slot: the mascot and the neutral drawings arrive here. Decoration; it is hidden from assistive technology. */
		illustration?: Snippet;
		/** The one action: a button or a link. */
		action?: Snippet;
		headingLevel?: 2 | 3 | 4;
		/** Less room around it, for an empty state inside a card. */
		compact?: boolean;
		class?: string;
	}

	let {
		title,
		text,
		icon,
		illustration,
		action,
		headingLevel = 2,
		compact = false,
		class: className
	}: Props = $props();
</script>

<!--
	@component
	What a screen shows when it has nothing to list: a picture, a sentence about
	what belongs here and one action (09, "States every screen defines").
-->
<div class={['empty', className]} data-compact={compact || undefined}>
	{#if illustration}
		<div class="picture" aria-hidden="true">{@render illustration()}</div>
	{:else if icon}
		<span class="glyph"><Icon name={icon} size="xl" /></span>
	{/if}
	<svelte:element this={`h${headingLevel}`} class="title">{title}</svelte:element>
	{#if text}
		<p class="text">{text}</p>
	{/if}
	{#if action}
		<div class="action">{@render action()}</div>
	{/if}
</div>

<style>
	/*
	 * A slot that waits to be filled: a dashed outline on a raised surface. Inside a card or a
	 * table, whose frame is already drawn, it is only its content.
	 */
	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.5rem;
		padding: 3rem 1.5rem;
		border: 2px dashed var(--line-strong);
		border-radius: var(--radius-card);
		background-color: var(--surface-raised);
		text-align: center;
	}

	.empty[data-compact] {
		padding: 1.75rem 1rem;
	}

	:global(:is(.card, .frame)) .empty {
		border: 0;
		background-color: transparent;
	}

	.glyph {
		--icon-size-xl: 2.25rem;

		display: grid;
		place-items: center;
		width: 4.5rem;
		height: 4.5rem;
		margin-block-end: 0.5rem;
		border-radius: 50%;
		background-color: var(--accent-tint);
		color: var(--accent-text);
	}

	.empty[data-compact] .glyph {
		--icon-size-xl: 1.75rem;

		width: 3.5rem;
		height: 3.5rem;
	}

	.picture {
		display: flex;
		justify-content: center;
		width: 100%;
	}

	.title {
		font-size: var(--text-heading);
		font-weight: var(--text-heading--font-weight);
		line-height: var(--text-heading--line-height);
	}

	.text {
		max-width: 52ch;
		color: var(--ink-muted);
	}

	.action {
		margin-block-start: 0.5rem;
	}
</style>
