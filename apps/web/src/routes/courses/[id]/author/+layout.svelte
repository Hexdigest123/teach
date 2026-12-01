<script lang="ts">
	import { pageTitle } from '#lib/brand.ts';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
</script>

<svelte:head>
	<title>{pageTitle(m.author_title({ course: data.course.title }))}</title>
</svelte:head>

<PageHeader level={2} size="heading" title={m.author_heading()} />

<div class="mt-6">
	{@render children()}
</div>
