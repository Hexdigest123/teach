<script lang="ts">
	import { pageTitle } from '#lib/brand.ts';
	import { m } from '#lib/paraglide/messages.js';
	import PhotoFlow from '#lib/components/handwriting/PhotoFlow.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>{pageTitle(m.handwriting_page_title({ course: data.course.title }))}</title>
</svelte:head>

<div class="screen">
	<main id="main" tabindex="-1" class="content">
		<PhotoFlow
			courseId={data.course.id}
			sessionId={data.sessionId}
			lang={data.course.locale}
			task={data.task}
			capture={data.capture}
			last={data.task.position === data.total}
		/>
	</main>
</div>

<style>
	.screen {
		min-height: 100dvh;
		background-color: var(--check-tint);
		color: var(--ink);
	}

	.content {
		max-width: 64rem;
		margin-inline: auto;
		padding: 2rem 1rem 12rem;
	}

	.content:focus {
		outline: none;
	}
</style>
