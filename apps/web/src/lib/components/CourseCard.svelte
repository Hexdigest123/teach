<script lang="ts">
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import { daysText, examDateText, roleLabel, statusLabel } from '#lib/courses/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { CourseSummary } from '#lib/server/courses/courses.ts';
	import Card from './Card.svelte';
	import Chip from './Chip.svelte';
	import Link from './Link.svelte';

	interface Props {
		course: CourseSummary;
		/** The level of the heading of the card: 2 under a page title. */
		headingLevel?: 2 | 3;
		/** What waits in the course and the way to start: the Today screen puts them under the facts. */
		footer?: Snippet;
	}

	let { course, headingLevel = 2, footer }: Props = $props();

	const locale = getLocale();
	const exam = $derived(
		course.examDate === null
			? null
			: course.daysRemaining === null
				? examDateText(course.examDate, locale)
				: `${examDateText(course.examDate, locale)}, ${daysText(course.daysRemaining)}`
	);
</script>

<!--
	@component
	A course in a list: its title as the link to its overview, and the facts that tell courses
	apart at a glance: state, the role of a person who is not its owner, subject, exam date and
	the number of files. A learner is not told how many files built the course.
-->
<Card as="li" class="grid gap-3">
	<svelte:element this={`h${headingLevel}`} class="text-heading">
		<Link href={resolve('/courses/[id]', { id: course.id })} variant="standalone">
			{course.title}
		</Link>
	</svelte:element>
	<div class="flex flex-wrap items-center gap-2">
		<Chip>{statusLabel[course.status]()}</Chip>
		{#if course.role !== 'owner'}
			<Chip icon="user">{roleLabel[course.role]()}</Chip>
		{/if}
		{#if course.subject !== ''}
			<Chip>{course.subject}</Chip>
		{/if}
		{#if exam !== null}
			<Chip icon="calendar">{exam}</Chip>
		{/if}
		{#if course.role !== 'learner'}
			<Chip icon="file">{m.courses_sources_count({ count: course.sourceCount })}</Chip>
		{/if}
	</div>
	{@render footer?.()}
</Card>
