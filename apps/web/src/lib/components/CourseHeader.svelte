<script lang="ts">
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import { roleLabel, statusLabel } from '#lib/courses/labels.ts';
	import type { CourseMemberRole, CourseStatus } from '@teach/core';
	import Icon from './Icon.svelte';

	interface Props {
		course: {
			id: string;
			title: string;
			subject: string;
			status: CourseStatus;
			role: CourseMemberRole;
		};
		/** The title is the h1 of every page of the course; on all but the dashboard it links back to it. */
		linked?: boolean;
		/** Display size for the pages of the learner, heading size for the pages that manage the course. */
		size?: 'display' | 'heading';
		/** The way to the other area: managing the course, or back to it. */
		action?: Snippet;
		class?: string;
	}

	let { course, linked = false, size = 'display', action, class: className }: Props = $props();
</script>

<!--
	@component
	The top of every page of a course: a tile in the colour the person gave the course, the subject,
	the title as the page's one h1, the role of a person who is not its owner and a state other than
	active, each a word with an icon, and the way to the other area of the course at its end.
-->
<header class={['course-head', className]} data-size={size}>
	<span class="tile" aria-hidden="true"><Icon name="course" /></span>
	<div class="titles">
		{#if course.subject !== ''}
			<p class="eyebrow">{course.subject}</p>
		{/if}
		<h1 class={['title', size === 'display' ? 'text-display' : 'text-heading']}>
			{#if linked}<a href={resolve('/courses/[id]', { id: course.id })} class="title-link">
					{course.title}
				</a>{:else}{course.title}{/if}
		</h1>
		{#if course.role !== 'owner' || course.status !== 'active'}
			<ul class="facts">
				{#if course.role !== 'owner'}
					<li><Icon name="user" size="sm" />{roleLabel[course.role]()}</li>
				{/if}
				{#if course.status !== 'active'}
					<li><Icon name="info" size="sm" />{statusLabel[course.status]()}</li>
				{/if}
			</ul>
		{/if}
	</div>
	{#if action}
		<div class="action">{@render action()}</div>
	{/if}
</header>

<style>
	.course-head {
		display: flex;
		align-items: center;
		gap: 1rem;
	}

	/* The colour of the course, as a chunky tile: its icon, white, on the deep shade. */
	.tile {
		display: grid;
		flex: none;
		place-items: center;
		width: 3.5rem;
		height: 3.5rem;
		border: 2px solid color-mix(in oklab, var(--course-deep), black 30%);
		border-block-end-width: 5px;
		border-radius: var(--radius-card);
		background-color: var(--course-deep);
		color: var(--on-deep);
	}

	.course-head[data-size='heading'] .tile {
		width: 2.75rem;
		height: 2.75rem;
	}

	.titles {
		display: grid;
		flex: 1;
		justify-items: start;
		gap: 0.125rem;
		min-width: 0;
	}

	.eyebrow {
		color: var(--course-text);
		font-size: var(--text-caption);
		font-weight: 800;
	}

	.title {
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

	.facts {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 1rem;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-weight: 700;
	}

	.facts li {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
	}

	.action {
		flex: none;
	}

	/* On a phone the way to the other area goes under the title, and the tile steps back. */
	@media (max-width: 40rem) {
		.course-head {
			flex-wrap: wrap;
		}

		.tile {
			display: none;
		}

		.action {
			flex-basis: 100%;
		}
	}
</style>
