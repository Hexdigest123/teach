<script lang="ts">
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import { daysText, examDateText, roleLabel, statusLabel } from '#lib/courses/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { CourseMemberRole, CourseStatus } from '@teach/core';
	import CourseArt from './CourseArt.svelte';
	import Icon from './Icon.svelte';

	interface Props {
		course: {
			id: string;
			title: string;
			subject: string;
			status: CourseStatus;
			role: CourseMemberRole;
			examDate: string | null;
			daysRemaining: number | null;
		};
		/** The title is the h1 of every page of the course; on all but the overview it links back to it. */
		linked?: boolean;
		/** The main action of the course, such as starting a session. */
		action?: Snippet;
		class?: string;
	}

	let { course, linked = false, action, class: className }: Props = $props();

	const locale = getLocale();
	// The count of days is the big number while the exam is two days away or more; the last
	// days, and a passed exam, are said in words.
	const countdown = $derived(
		course.examDate === null || course.daysRemaining === null || course.daysRemaining < 2
			? null
			: course.daysRemaining
	);
</script>

<!--
	@component
	The band at the top of every page of a course (09, "Course overview"): the title on the colour
	the person gave the course, its subject, the exam, the role of a person who is not its owner and
	a state other than active, the days to the exam as a counter, and the main action. Colour is
	identity only; every fact is a word with an icon. The shapes behind it are decoration.
-->
<header class={['banner', className]}>
	<CourseArt seed={course.id} on="deep" />
	<div class="body">
		{#if course.subject !== ''}
			<p class="eyebrow">{course.subject}</p>
		{/if}
		<h1 class="title">
			{#if linked}<a href={resolve('/courses/[id]', { id: course.id })} class="title-link">
					{course.title}
				</a>{:else}{course.title}{/if}
		</h1>
		<ul class="facts">
			{#if course.examDate !== null}
				<li>
					<Icon name="calendar" size="sm" />{examDateText(course.examDate, locale)}{countdown ===
						null && course.daysRemaining !== null
						? `, ${daysText(course.daysRemaining)}`
						: ''}
				</li>
			{/if}
			{#if course.role !== 'owner'}
				<li><Icon name="user" size="sm" />{roleLabel[course.role]()}</li>
			{/if}
			{#if course.status !== 'active'}
				<li><Icon name="info" size="sm" />{statusLabel[course.status]()}</li>
			{/if}
		</ul>
		{#if action}
			<div class="action">{@render action()}</div>
		{/if}
	</div>
	{#if countdown !== null}
		<p class="countdown">
			<span class="count">{countdown}</span>
			<span class="unit">{m.courses_days_to_exam()}</span>
		</p>
	{/if}
</header>

<style>
	.banner {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1.5rem;
		min-height: 11rem;
		padding: 1.75rem 2rem;
		overflow: hidden;
		border: 2px solid color-mix(in oklab, var(--course-deep), black 30%);
		border-block-end-width: 6px;
		border-radius: var(--radius-sheet);
		background-color: var(--course-deep);
		color: var(--on-deep);
		isolation: isolate;
	}

	/* On a phone the text covers the shapes; they step back so that white stays readable. */
	@media (max-width: 40rem) {
		.banner :global(.course-art) {
			opacity: 0.4;
		}
	}

	.body {
		position: relative;
		display: grid;
		justify-items: start;
		gap: 0.375rem;
		min-width: 0;
	}

	/* The subject is a white tag, so that it reads at its small size on every course colour. */
	.eyebrow {
		padding: 0.125rem 0.625rem;
		border-radius: 9999px;
		background-color: var(--surface-raised);
		color: var(--course-text);
		font-size: var(--text-caption);
		font-weight: 800;
	}

	.title {
		font-size: var(--text-display);
		font-weight: 900;
		line-height: var(--text-display--line-height);
		letter-spacing: -0.02em;
		overflow-wrap: anywhere;
	}

	.title-link {
		color: inherit;
		text-decoration: none;
		text-decoration-thickness: 3px;
		text-underline-offset: 0.15em;
	}

	.title-link:hover {
		text-decoration-line: underline;
	}

	/* Large text (19 px, bold): white on the deep shade needs 3 to 1 at this size, which every colour meets. */
	.facts {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 1.25rem;
		font-size: 1.1875rem;
		font-weight: 700;
	}

	.facts li {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
	}

	.action {
		margin-block-start: 0.75rem;
	}

	/* The counter stands on the band as a card of its own, in the deep shade of the course. */
	.countdown {
		position: relative;
		display: grid;
		flex: none;
		justify-items: center;
		min-width: 7.5rem;
		padding: 0.875rem 1rem 0.75rem;
		border: 2px solid var(--course-deep);
		border-block-end-width: 5px;
		border-radius: var(--radius-card);
		background-color: var(--surface-raised);
		text-align: center;
	}

	.count {
		color: var(--course-text);
		font-size: 2.75rem;
		font-weight: 900;
		font-variant-numeric: tabular-nums;
		line-height: 1;
	}

	.unit {
		max-width: 7rem;
		margin-block-start: 0.25rem;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-weight: 700;
		line-height: 1.2;
	}

	@media (max-width: 40rem) {
		.banner {
			flex-direction: column;
			align-items: stretch;
			min-height: 0;
			padding: 1.25rem;
		}

		.countdown {
			display: flex;
			align-items: baseline;
			justify-content: flex-start;
			gap: 0.5rem;
			padding: 0.5rem 0.875rem;
		}

		.count {
			font-size: var(--text-counter);
		}

		.unit {
			max-width: none;
		}
	}
</style>
