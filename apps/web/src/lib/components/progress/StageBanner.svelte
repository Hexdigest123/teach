<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		/** The heading, such as "Stage 2". */
		title: string;
		level?: 2 | 3 | 4;
		id?: string;
		/** More on the right, such as a count. */
		children?: Snippet;
	}

	let { title, level = 3, id, children }: Props = $props();
</script>

<!--
	@component
	Opens a stage on the skill path in the colour of the course (09, "Stage banner"). The colour
	is the identity of the course and means nothing else; the heading carries the words.
-->
<div class="banner">
	<svelte:element this={`h${level}`} {id} class="title">{title}</svelte:element>
	{#if children}<span class="extra">{@render children()}</span>{/if}
</div>

<style>
	.banner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.5rem 1rem;
		border: 2px solid var(--course-deep);
		border-block-end-width: 4px;
		border-radius: var(--radius-card);
		background-color: var(--course);
		color: var(--course-ink);
	}

	.title {
		font-size: 1.0625rem;
		font-weight: 800;
		line-height: 1.3;
	}

	.extra {
		font-size: var(--text-caption);
		font-weight: 600;
	}
</style>
