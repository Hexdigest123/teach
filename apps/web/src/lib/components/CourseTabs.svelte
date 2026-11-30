<script lang="ts">
	import { resolve } from '$app/paths';
	import { courseTabs, type CourseTabKey } from '#lib/courses/tabs.ts';
	import { m } from '#lib/paraglide/messages.js';
	import SubNav from './SubNav.svelte';
	import type { SubNavItem } from './types.ts';

	interface Props {
		courseId: string;
		/** The tabs the person's role may open, in the order they are shown. */
		tabs: readonly CourseTabKey[];
		/** The tab of the page that is open; none for a page that has no tab. */
		current: CourseTabKey | null;
		class?: string;
	}

	let { courseId, tabs, current, class: className }: Props = $props();

	const items = $derived<SubNavItem[]>(
		tabs.map((key) => ({
			// The course routes are all below one id; the tab's own path is appended to it.
			href: `${resolve('/courses/[id]', { id: courseId })}${courseTabs[key].path}`,
			label: courseTabs[key].label(),
			icon: courseTabs[key].icon,
			current: key === current
		}))
	);

	let bar = $state<HTMLElement | null>(null);

	// On a phone the open tab can lie outside the visible part of the row.
	$effect(() => {
		void current;
		const row = bar?.querySelector('nav');
		const open = row?.querySelector<HTMLElement>('[aria-current="page"]');
		if (row && open) row.scrollLeft = open.offsetLeft - (row.clientWidth - open.clientWidth) / 2;
	});
</script>

<!--
	@component
	The pages of one course, side by side, for the pages the role of the person may open. One bar
	for every page of the course, so that nothing is reached only from another page. The tabs come
	filtered from the central guard table (`visibleCourseTabs`).
-->
<div bind:this={bar} class={className}>
	<SubNav label={m.progress_nav_label()} {items} size="dense" scroll />
</div>
