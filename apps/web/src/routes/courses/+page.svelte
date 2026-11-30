<script lang="ts">
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Disclosure from '#lib/components/Disclosure.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Link from '#lib/components/Link.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { daysText, examDateText, roleLabel, statusLabel } from '#lib/courses/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Course = PageProps['data']['courses'][number];

	const locale = getLocale();
</script>

<svelte:head>
	<title>{pageTitle(m.courses_title())}</title>
</svelte:head>

{#snippet courseCard(course: Course)}
	<Card as="li" class="grid gap-3">
		<h2 class="text-heading">
			<Link href={resolve('/courses/[id]', { id: course.id })} variant="standalone">
				{course.title}
			</Link>
		</h2>
		<div class="flex flex-wrap items-center gap-2">
			<Chip>{statusLabel[course.status]()}</Chip>
			{#if course.role !== 'owner'}
				<Chip icon="user">{roleLabel[course.role]()}</Chip>
			{/if}
			{#if course.subject !== ''}
				<Chip>{course.subject}</Chip>
			{/if}
			{#if course.examDate !== null}
				<Chip icon="calendar">
					{examDateText(course.examDate, locale)}{#if course.daysRemaining !== null}, {daysText(
							course.daysRemaining
						)}{/if}
				</Chip>
			{/if}
			{#if course.role !== 'learner'}
				<Chip icon="file">{m.courses_sources_count({ count: course.sourceCount })}</Chip>
			{/if}
		</div>
	</Card>
{/snippet}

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
				{@render courseCard(course)}
			{/each}
		</ul>
	{/if}
</section>

{#if data.archived.length > 0}
	<section class="mt-8">
		<Disclosure summary={m.courses_archived({ count: data.archived.length })}>
			<ul class="mt-4 grid gap-4 sm:grid-cols-2" aria-label={m.courses_archived_list_label()}>
				{#each data.archived as course (course.id)}
					{@render courseCard(course)}
				{/each}
			</ul>
		</Disclosure>
	</section>
{/if}
