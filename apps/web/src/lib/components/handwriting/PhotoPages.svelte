<script lang="ts">
	import type { Region } from '@teach/handwriting';
	import { m } from '#lib/paraglide/messages.js';
	import Button from '../Button.svelte';

	interface Props {
		courseId: string;
		captureId: string;
		pages: { page: number; available: boolean }[];
		/** The parts the reader was not sure of; their boxes are drawn on the page. */
		regions?: Region[];
		/** The path of the region to emphasise. Choosing it shows the page it is on. */
		active?: string | null;
	}

	let { courseId, captureId, pages, regions = [], active = null }: Props = $props();

	let shown = $state(1);
	// A region that is chosen brings its page to the front.
	$effect(() => {
		const region = regions.find((entry) => entry.path === active);
		if (region) shown = region.page;
	});
	const current = $derived(pages[shown - 1] ?? pages[0]);
	const here = $derived(regions.filter((region) => region.page === shown && region.box !== null));
</script>

<!--
	@component
	The photographed pages of an answer, with a frame around every part that the reader was not
	sure of. The frame is the accent colour and a dashed line; it carries no verdict.
-->
<figure class="photo">
	{#if current?.available}
		<div class="stage">
			<img
				class="image"
				src={`/courses/${courseId}/study/photo/${captureId}/page/${current.page}`}
				alt={m.handwriting_page_alt({ page: current.page + 1 })}
			/>
			{#each here as region (region.path)}
				<span
					class="frame"
					class:active={region.path === active}
					style:left="{region.box!.x * 100}%"
					style:top="{region.box!.y * 100}%"
					style:width="{region.box!.w * 100}%"
					style:height="{region.box!.h * 100}%"
					aria-hidden="true"
				></span>
			{/each}
		</div>
	{:else}
		<p class="gone">{m.handwriting_photo_removed()}</p>
	{/if}
	{#if pages.length > 1}
		<figcaption class="pager">
			{#each pages as entry (entry.page)}
				<Button
					variant={entry.page + 1 === shown ? 'primary' : 'secondary'}
					aria-pressed={entry.page + 1 === shown}
					onclick={() => (shown = entry.page + 1)}
				>
					{m.handwriting_page_number({ page: entry.page + 1 })}
				</Button>
			{/each}
		</figcaption>
	{/if}
</figure>

<style>
	.photo {
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.stage {
		position: relative;
		line-height: 0;
		border: 2px solid var(--line-strong);
		border-radius: var(--radius-control);
		overflow: hidden;
	}

	.image {
		display: block;
		width: 100%;
		height: auto;
	}

	.frame {
		position: absolute;
		box-sizing: border-box;
		border: 2px dashed var(--accent-deep);
		background-color: color-mix(in srgb, var(--accent) 18%, transparent);
		pointer-events: none;
	}

	.frame.active {
		border-style: solid;
		border-width: 3px;
		background-color: color-mix(in srgb, var(--accent) 35%, transparent);
	}

	.gone {
		margin: 0;
		padding: 2rem 1rem;
		text-align: center;
		color: var(--ink-muted);
		background-color: var(--surface-sunken);
		border-radius: var(--radius-control);
	}

	.pager {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
</style>
