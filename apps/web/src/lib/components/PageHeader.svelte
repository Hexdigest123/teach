<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		/** The one heading of the page. */
		title: string;
		/** 1 for a page. A header inside another page, such as a sample or a nested view, is not the h1. */
		level?: 1 | 2 | 3;
		/** A sentence under it that says what the page is for. */
		text?: string;
		/** Display for the pages of a person, heading for review and admin screens. */
		size?: 'display' | 'heading';
		/** The heading can take the focus, for a page that changes in place and moves the person to its new title. */
		focusable?: boolean;
		ref?: HTMLElement | null;
		/** More text under the title, in place of `text`: paragraphs. */
		children?: Snippet;
		class?: string;
	}

	let {
		title,
		level = 1,
		text,
		size = 'display',
		focusable = false,
		ref = $bindable(null),
		children,
		class: className
	}: Props = $props();
</script>

<!--
	@component
	The title of a page, the h1, with the sentence under it. One component for
	every page, so that the sizes and the space between are the same.
-->
<div class={['header', className]} data-size={size}>
	<!-- Only -1: the heading takes the focus from a script and is not a stop of the tab key. -->
	<svelte:element
		this={`h${level}`}
		bind:this={ref}
		tabindex={focusable ? -1 : undefined}
		class={size === 'display' ? 'text-display' : 'text-heading'}
	>
		{title}
	</svelte:element>
	{#if text}
		<p class="text">{text}</p>
	{/if}
	{#if children}
		<div class="more">{@render children()}</div>
	{/if}
</div>

<style>
	.header :global(:is(h1, h2, h3)) {
		overflow-wrap: anywhere;
	}

	.text,
	.more {
		max-width: 65ch;
		margin-block-start: 0.75rem;
		color: var(--ink-muted);
	}

	.header[data-size='heading'] .text,
	.header[data-size='heading'] .more {
		margin-block-start: 0.5rem;
	}

	.more {
		display: grid;
		gap: 0.75rem;
	}
</style>
