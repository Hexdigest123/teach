<script lang="ts">
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import Button from '#lib/components/Button.svelte';
	import CourseHeader from '#lib/components/CourseHeader.svelte';
	import CourseTabs from '#lib/components/CourseTabs.svelte';
	import ManageNav from '#lib/components/ManageNav.svelte';
	import PageSkeleton from '#lib/components/PageSkeleton.svelte';
	import { provideAccentPreview } from '#lib/courses/accent-preview.svelte.ts';
	import {
		courseArea,
		courseRest,
		currentLearnTab,
		currentManagePlace,
		manageGroups
	} from '#lib/courses/nav.ts';
	import { isSessionScreen } from '#lib/courses/session-route.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	// The settings of the course show a colour that is chosen before it is saved.
	const preview = provideAccentPreview();

	// A session screen has its own header and no navigation.
	const session = $derived(isSessionScreen(page.route.id, page.data));
	const rest = $derived(courseRest((navigating.to?.url ?? page.url).pathname, data.course.id));
	const area = $derived(courseArea(rest, data.courseNav.mayManage));
	const tab = $derived(area === 'learn' ? currentLearnTab(rest) : null);
	const place = $derived(area === 'manage' ? currentManagePlace(rest) : null);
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
	// Managing opens at the first section the role may open.
	const firstManaged = $derived.by(() => {
		const group = data.courseNav.manage[0];
		return group === undefined ? '' : manageGroups[group.key].entries[group.entries[0]].path;
	});
</script>

{#snippet content()}
	<div aria-busy={loading}>
		{#if loading}
			<PageSkeleton label={m.progress_loading()} />
		{:else}
			{@render children()}
		{/if}
	</div>
{/snippet}

{#if session}
	{@render children()}
{:else}
	<div data-course={preview.current ?? data.courseAccent}>
		<CourseHeader
			course={{ ...data.course, role: data.courseRole }}
			linked={tab !== 'dashboard'}
			size={area === 'manage' ? 'heading' : 'display'}
		>
			{#snippet action()}
				{#if area === 'manage'}
					<Button href={home} variant="secondary" size="dense" icon="arrow-left">
						{m.coursenav_study_exit()}
					</Button>
				{:else if data.courseNav.mayManage}
					<Button href={`${home}${firstManaged}`} variant="secondary" size="dense" icon="settings">
						{m.coursenav_manage()}
					</Button>
				{:else}
					<Button href={`${home}/settings`} variant="quiet" size="dense" icon="settings">
						{m.progress_nav_settings()}
					</Button>
				{/if}
			{/snippet}
		</CourseHeader>
		{#if area === 'manage'}
			<div class="manage mt-6">
				<ManageNav courseId={data.course.id} groups={data.courseNav.manage} current={place} />
				<div class="min-w-0">{@render content()}</div>
			</div>
		{:else}
			<CourseTabs
				courseId={data.course.id}
				tabs={data.courseNav.learn}
				current={tab}
				class="mt-5"
			/>
			<div class="mt-8">{@render content()}</div>
		{/if}
	</div>
{/if}

<style>
	/* The sidebar beside the page; on a phone the drawer above it. */
	.manage {
		display: grid;
		gap: 1.5rem;
		align-items: start;
	}

	@media (min-width: 64.0625rem) {
		.manage {
			grid-template-columns: 15rem minmax(0, 1fr);
		}
	}
</style>
