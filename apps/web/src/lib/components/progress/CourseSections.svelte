<script lang="ts">
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { daysText, examDateText } from '#lib/courses/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import Chip from '../Chip.svelte';
	import PageSkeleton from '../PageSkeleton.svelte';
	import SubNav from '../SubNav.svelte';
	import type { SubNavItem } from '../types.ts';

	interface Props {
		course: {
			id: string;
			title: string;
			/** The colour of the course for this person. */
			accent: string;
			examDate?: string | null;
			daysRemaining?: number | null;
		};
		current: 'progress' | 'skills' | 'settings';
		/** The colour to show instead of the stored one, for the preview in the settings. */
		accent?: string;
		children: Snippet;
	}

	let { course, current, accent, children }: Props = $props();

	const locale = getLocale();
	const items = $derived<SubNavItem[]>([
		{
			href: resolve('/courses/[id]', { id: course.id }),
			label: m.progress_nav_overview(),
			icon: 'course'
		},
		{
			href: resolve('/courses/[id]/progress', { id: course.id }),
			label: m.progress_nav_progress(),
			icon: 'forecast',
			current: current === 'progress'
		},
		{
			href: resolve('/courses/[id]/skills', { id: course.id }),
			label: m.progress_nav_skills(),
			icon: 'view-path',
			current: current === 'skills'
		},
		{
			href: resolve('/courses/[id]/settings', { id: course.id }),
			label: m.progress_nav_settings(),
			icon: 'settings',
			current: current === 'settings'
		}
	]);

	// While another page of this area loads, its place shows the outline of a page. A list that
	// asks again with another order or page keeps its page and shows its own outline.
	const loading = $derived.by(() => {
		const to = navigating.to?.route.id;
		return (
			to !== undefined &&
			to !== null &&
			/^\/courses\/\[id\]\/(progress|skills|settings)/.test(to) &&
			to !== page.route.id
		);
	});
</script>

<!--
	@component
	The frame of the screens of one course for one learner: a band with the course title in the
	colour the person gave the course, the exam date and the days left, and the links between
	progress, skills and settings. The colour is identity only (09, "Colour").
-->
<div data-course={accent ?? course.accent} class="frame">
	<header class="band">
		<h1 class="title">{course.title}</h1>
		{#if course.examDate}
			<Chip icon="calendar">
				{examDateText(course.examDate, locale)}{course.daysRemaining === null ||
				course.daysRemaining === undefined
					? ''
					: `, ${daysText(course.daysRemaining)}`}
			</Chip>
		{/if}
	</header>
	<SubNav label={m.progress_nav_label()} {items} class="mt-4" />
	<div class="mt-6" aria-busy={loading}>
		{#if loading}
			<PageSkeleton label={m.progress_loading()} />
		{:else}
			{@render children()}
		{/if}
	</div>
</div>

<style>
	.band {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 1rem 1.25rem;
		border: 2px solid var(--course-deep);
		border-block-end-width: 4px;
		border-radius: var(--radius-card);
		background-color: var(--course);
		color: var(--course-ink);
	}

	.title {
		font-size: var(--text-display);
		font-weight: var(--text-display--font-weight);
		line-height: var(--text-display--line-height);
		overflow-wrap: anywhere;
	}
</style>
