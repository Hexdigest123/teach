<script lang="ts">
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import CourseCard from '#lib/components/CourseCard.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Link from '#lib/components/Link.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>{pageTitle(m.today_title())}</title>
</svelte:head>

<PageHeader title={m.today_title()} />
{#if data.courses.length === 0}
	<EmptyState class="mt-6" icon="today" title={m.today_empty()}>
		{#snippet action()}
			<Button href={resolve('/courses/new')} icon="plus">{m.courses_new()}</Button>
		{/snippet}
	</EmptyState>
{:else}
	<ul class="mt-6 grid gap-4 sm:grid-cols-2" aria-label={m.courses_list_label()}>
		{#each data.courses as course (course.id)}
			<CourseCard {course} />
		{/each}
	</ul>
	<div class="mt-4">
		<Link href={resolve('/courses')} variant="standalone">{m.courses_title()}</Link>
	</div>
{/if}
