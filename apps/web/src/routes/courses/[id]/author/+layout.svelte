<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { pageTitle } from '#lib/brand.ts';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import SubNav from '#lib/components/SubNav.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	const sections = [
		{
			route: '/courses/[id]/author/templates',
			segment: '/author/templates',
			label: () => m.author_nav_templates()
		},
		{
			route: '/courses/[id]/author/items',
			segment: '/author/items',
			label: () => m.author_nav_items()
		},
		{
			route: '/courses/[id]/author/skills',
			segment: '/author/skills',
			label: () => m.author_nav_skills()
		}
	] as const;

	const items = $derived(
		sections.map((section) => ({
			href: resolve(section.route, { id: data.course.id }),
			label: section.label(),
			current: page.url.pathname.includes(section.segment)
		}))
	);
</script>

<svelte:head>
	<title>{pageTitle(m.author_title({ course: data.course.title }))}</title>
</svelte:head>

<PageHeader size="heading" title={m.author_title({ course: data.course.title })} />
<SubNav label={m.author_nav_label()} {items} size="dense" class="mt-4" />

<div class="mt-6">
	{@render children()}
</div>
