<script lang="ts">
	import { resolve } from '$app/paths';
	import { learnTabs, type LearnTabKey } from '#lib/courses/nav.ts';
	import { m } from '#lib/paraglide/messages.js';
	import SubNav from './SubNav.svelte';
	import type { SubNavItem } from './types.ts';

	interface Props {
		courseId: string;
		/** The tabs the person's role may open, in the order they are shown. */
		tabs: readonly LearnTabKey[];
		/** The tab of the page that is open; none for a page that has no tab. */
		current: LearnTabKey | null;
		class?: string;
	}

	let { courseId, tabs, current, class: className }: Props = $props();

	const items = $derived<SubNavItem[]>(
		tabs.map((key) => ({
			// The course routes are all below one id; the tab's own path is appended to it.
			href: `${resolve('/courses/[id]', { id: courseId })}${learnTabs[key].path}`,
			label: learnTabs[key].label(),
			icon: learnTabs[key].icon,
			current: key === current
		}))
	);
</script>

<!--
	@component
	The pages of learning in a course, side by side: the lesson path, the practice hub, progress,
	the mock exam and the board. The work of building the course is not here: it has its own area with a
	sidebar (`ManageNav`). On a phone the row scrolls and SubNav brings the open tab into view.
-->
<SubNav label={m.progress_nav_label()} {items} size="dense" scroll class={className} />
