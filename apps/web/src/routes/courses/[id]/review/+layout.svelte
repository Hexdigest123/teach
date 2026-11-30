<script lang="ts">
	import { pageTitle } from '#lib/brand.ts';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import BuildNav from '#lib/components/review/BuildNav.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
</script>

<svelte:head>
	<title>{pageTitle(`${m.review_title()} · ${data.course.title}`)}</title>
</svelte:head>

<PageHeader level={2} size="heading" title={m.review_title()} />
<BuildNav courseId={data.course.id} class="mt-4" />

<div class="mt-6">
	{@render children()}
</div>
