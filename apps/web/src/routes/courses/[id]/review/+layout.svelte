<script lang="ts">
	import { page } from '$app/state';
	import { pageTitle } from '#lib/brand.ts';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	// The queues without a heading of their own are named as in the sidebar of managing the course.
	const headings: Record<string, () => string> = {
		'/courses/[id]/review/graph': () => m.review_nav_graph(),
		'/courses/[id]/review/mapping': () => m.review_nav_mapping(),
		'/courses/[id]/review/weights': () => m.review_nav_weights()
	};
	const heading = $derived(page.route.id === null ? undefined : headings[page.route.id]);
</script>

<svelte:head>
	<title>{pageTitle(`${m.review_title()} · ${data.course.title}`)}</title>
</svelte:head>

{#if heading}
	<PageHeader level={2} size="heading" title={heading()} class="mb-6" />
{/if}
{@render children()}
