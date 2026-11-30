<script lang="ts">
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Link from '#lib/components/Link.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import BuildNav from '#lib/components/review/BuildNav.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
</script>

<svelte:head>
	<title>{pageTitle(`${m.review_title()} · ${data.course.title}`)}</title>
</svelte:head>

<Link href={resolve('/courses/[id]', { id: data.course.id })} variant="standalone">
	{data.course.title}
</Link>
<PageHeader size="heading" title={m.review_title()} class="mt-2" />
<BuildNav courseId={data.course.id} class="mt-4" />

<div class="mt-6">
	{@render children()}
</div>
