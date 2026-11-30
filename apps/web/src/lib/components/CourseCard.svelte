<script lang="ts">
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import { daysText, examDateText, roleLabel, statusLabel } from '#lib/courses/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { CourseSummary } from '#lib/server/courses/courses.ts';
	import CourseArt from './CourseArt.svelte';
	import Icon from './Icon.svelte';

	interface Props {
		course: CourseSummary;
		/** The level of the heading of the card: 2 under a page title. */
		headingLevel?: 2 | 3;
		/** What waits in the course and the way to start: the Today screen puts them under the facts. */
		footer?: Snippet;
	}

	let { course, headingLevel = 2, footer }: Props = $props();

	const locale = getLocale();
	const href = $derived(resolve('/courses/[id]', { id: course.id }));
	// The first letter of the title, as the mark of the course on its cover.
	const monogram = $derived([...course.title.trim()][0]?.toLocaleUpperCase(locale) ?? '');
</script>

<!--
	@component
	A course in a list: a cover in the colour the person gave the course, with its own shapes and
	the first letter of its title, then the title, its subject and the facts that tell courses
	apart at a glance: the exam, the role of a person who is not its owner, the number of files for
	those who build it, and a state other than active. The whole card leads to the overview; the
	buttons of the footer stand above that link. A learner is not told how many files built the course.
-->
<li class="course-card" data-course={course.accent}>
	<div class="cover">
		<CourseArt seed={course.id} />
		{#if course.status !== 'active'}
			<span class="state"><Icon name="info" size="sm" />{statusLabel[course.status]()}</span>
		{/if}
		{#if course.daysRemaining !== null}
			<span class="when"><Icon name="clock" size="sm" />{daysText(course.daysRemaining)}</span>
		{/if}
		<span class="monogram" aria-hidden="true">{monogram}</span>
	</div>
	<div class="body">
		{#if course.subject !== ''}
			<p class="subject">{course.subject}</p>
		{/if}
		<svelte:element this={`h${headingLevel}`} class="title">
			<a {href} class="title-link">{course.title}</a>
		</svelte:element>
		<ul class="facts">
			{#if course.examDate !== null}
				<li><Icon name="calendar" size="sm" />{examDateText(course.examDate, locale)}</li>
			{/if}
			{#if course.role !== 'owner'}
				<li><Icon name="user" size="sm" />{roleLabel[course.role]()}</li>
			{/if}
			{#if course.role !== 'learner'}
				<li>
					<Icon name="files" size="sm" />{m.courses_sources_count({ count: course.sourceCount })}
				</li>
			{/if}
		</ul>
		{#if footer}
			<div class="footer">{@render footer()}</div>
		{/if}
	</div>
</li>

<style>
	.course-card {
		position: relative;
		display: flex;
		flex-direction: column;
		overflow: hidden;
		border: 2px solid var(--line);
		border-block-end-width: 5px;
		border-radius: var(--radius-sheet);
		background-color: var(--surface-raised);
		transition:
			transform var(--motion-duration-press) var(--motion-ease-out),
			border-color var(--motion-duration-press) var(--motion-ease-out);
	}

	.course-card:hover {
		border-color: var(--course-deep);
		transform: translateY(calc(var(--motion-distance-small) * -0.5));
	}

	.course-card:has(.title-link:focus-visible) {
		outline: 3px solid var(--focus);
		outline-offset: 2px;
	}

	.cover {
		position: relative;
		height: 6.5rem;
		border-block-end: 2px solid var(--course-deep);
		background-color: var(--course);
		isolation: isolate;
	}

	/* The labels on the cover: white tags with dark ink, so that they read on every course colour. */
	.state,
	.when {
		position: absolute;
		top: 0.75rem;
		display: inline-flex;
		align-items: center;
		gap: 0.3125rem;
		min-height: 1.625rem;
		padding: 0 0.625rem;
		border: 2px solid var(--course-deep);
		border-radius: 9999px;
		background-color: var(--surface-raised);
		color: var(--ink);
		font-size: 0.8125rem;
		font-weight: 800;
		white-space: nowrap;
	}

	.state {
		left: 0.75rem;
	}

	.when {
		right: 0.75rem;
	}

	.monogram {
		position: absolute;
		bottom: -1.75rem;
		left: 1.25rem;
		display: grid;
		place-items: center;
		width: 3.5rem;
		height: 3.5rem;
		border: 2px solid var(--course-deep);
		border-block-end-width: 4px;
		border-radius: var(--radius-card);
		background-color: var(--surface-raised);
		color: var(--course-text);
		font-size: 1.5rem;
		font-weight: 900;
		line-height: 1;
	}

	.body {
		display: flex;
		flex: 1;
		flex-direction: column;
		gap: 0.25rem;
		padding: 2.25rem 1.25rem 1.25rem;
	}

	.subject {
		color: var(--course-text);
		font-size: var(--text-caption);
		font-weight: 800;
	}

	.title {
		font-size: var(--text-heading);
		font-weight: 800;
		line-height: var(--text-heading--line-height);
		overflow-wrap: anywhere;
	}

	.title-link {
		color: var(--ink);
		text-decoration: none;
	}

	/* The link of the title covers the whole card, so that the card can be pressed anywhere. */
	.title-link::after {
		content: '';
		position: absolute;
		inset: 0;
		z-index: 1;
	}

	.title-link:focus-visible {
		outline: none;
	}

	.facts {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 1rem;
		margin-block-start: 0.375rem;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-weight: 500;
	}

	.facts li {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
	}

	/* The footer sits on the link of the card, so that its own buttons can be pressed. */
	.footer {
		position: relative;
		z-index: 2;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		margin-block-start: auto;
		padding-block-start: 1rem;
	}
</style>
