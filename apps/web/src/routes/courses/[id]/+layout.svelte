<script lang="ts">
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import Chip from '#lib/components/Chip.svelte';
	import CourseTabs from '#lib/components/CourseTabs.svelte';
	import Link from '#lib/components/Link.svelte';
	import PageSkeleton from '#lib/components/PageSkeleton.svelte';
	import { isSessionScreen } from '#lib/courses/session-route.ts';
	import { roleLabel, statusLabel } from '#lib/courses/labels.ts';
	import { currentCourseTab } from '#lib/courses/tabs.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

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
	<div data-course={data.courseAccent}>
		<header class="flex flex-wrap items-center gap-x-3 gap-y-2">
			<h1 class="text-display [overflow-wrap:anywhere]">
				{#if current === 'overview'}
					{data.course.title}
				{:else}
					<Link href={home} variant="standalone" class="text-ink! no-underline! hover:underline!">
						{data.course.title}
					</Link>
				{/if}
			</h1>
			<Chip>{statusLabel[data.course.status]()}</Chip>
			{#if data.courseRole !== 'owner'}
				<Chip icon="user">{roleLabel[data.courseRole]()}</Chip>
			{/if}
		</header>
		<CourseTabs courseId={data.course.id} tabs={data.courseTabs} {current} class="mt-4" />
		<div class="mt-6" aria-busy={loading}>
			{#if loading}
				<PageSkeleton label={m.progress_loading()} />
			{:else}
				{@render children()}
			{/if}
		</div>
	</div>
{/if}
