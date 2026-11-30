<script lang="ts">
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import CourseCard from '#lib/components/CourseCard.svelte';
	import Disclosure from '#lib/components/Disclosure.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>{pageTitle(m.courses_title())}</title>
</svelte:head>

<div class="flex flex-wrap items-center justify-between gap-3">
	<PageHeader title={m.courses_title()} />
	<Button href={resolve('/courses/new')} icon="plus">{m.courses_new()}</Button>
</div>

<section class="mt-6" aria-label={m.courses_list_label()}>
	{#if data.courses.length === 0}
		<EmptyState title={m.courses_empty_title()} text={m.courses_empty_text()} icon="course">
			{#snippet action()}
				<Button href={resolve('/courses/new')} icon="plus">{m.courses_new()}</Button>
			{/snippet}
		</EmptyState>
	{:else}
		<ul class="grid gap-4 sm:grid-cols-2" aria-label={m.courses_list_label()}>
			{#each data.courses as course (course.id)}
				<CourseCard {course} />
			{/each}
		</ul>
	{/if}
</section>

{#if data.archived.length > 0}
	<section class="mt-8">
		<Disclosure summary={m.courses_archived({ count: data.archived.length })}>
			<ul class="mt-4 grid gap-4 sm:grid-cols-2" aria-label={m.courses_archived_list_label()}>
				{#each data.archived as course (course.id)}
					<CourseCard {course} />
				{/each}
			</ul>
		</Disclosure>
	</section>
{/if}
