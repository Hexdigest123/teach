<script lang="ts">
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import Button from '#lib/components/Button.svelte';
	import CourseBanner from '#lib/components/CourseBanner.svelte';
	import CourseTabs from '#lib/components/CourseTabs.svelte';
	import PageSkeleton from '#lib/components/PageSkeleton.svelte';
	import { provideAccentPreview } from '#lib/courses/accent-preview.svelte.ts';
	import { isSessionScreen } from '#lib/courses/session-route.ts';
	import { currentCourseTab } from '#lib/courses/tabs.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	// The settings of the course show a colour that is chosen before it is saved.
	const preview = provideAccentPreview();

	// A session screen has its own header and no tab bar.
	const session = $derived(isSessionScreen(page.route.id, page.data));
	const current = $derived(
		currentCourseTab((navigating.to?.url ?? page.url).pathname, data.course.id)
	);
	// While another page of progress, skills or settings loads, its place shows the outline of a
	// page. A list that asks again with another order or page keeps its page and its own outline.
	const loading = $derived.by(() => {
		const to = navigating.to?.route.id;
		return (
			to !== undefined &&
			to !== null &&
			/^\/courses\/\[id\]\/(progress|skills|settings)/.test(to) &&
			to !== page.route.id
		);
	});
	const home = $derived(resolve('/courses/[id]', { id: data.course.id }));
</script>

{#if session}
	{@render children()}
{:else}
	<div data-course={preview.current ?? data.courseAccent}>
		<CourseBanner
			course={{
				...data.course,
				role: data.courseRole,
				examDate: data.courseExam.date,
				daysRemaining: data.courseExam.daysRemaining
			}}
			linked={current !== 'overview'}
		>
			{#snippet action()}
				{#if data.course.status === 'active' && current !== 'study'}
					<Button href={`${home}/study`} variant="secondary" icon="practice">
						{m.game_card_start()}
					</Button>
				{/if}
			{/snippet}
		</CourseBanner>
		<CourseTabs courseId={data.course.id} tabs={data.courseTabs} {current} class="mt-4" />
		<div class="mt-8" aria-busy={loading}>
			{#if loading}
				<PageSkeleton label={m.progress_loading()} />
			{:else}
				{@render children()}
			{/if}
		</div>
	</div>
{/if}
