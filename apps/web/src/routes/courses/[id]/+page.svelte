<script lang="ts">
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Alert from '#lib/components/Alert.svelte';
	import Button from '#lib/components/Button.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Illustration from '#lib/components/mascot/Illustration.svelte';
	import PathSidePanel from '#lib/components/path/PathSidePanel.svelte';
	import PathTrail from '#lib/components/path/PathTrail.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const processingHref = $derived(resolve('/courses/[id]/processing', { id: data.course.id }));
	const practiceHref = $derived(resolve('/courses/[id]/practice', { id: data.course.id }));
	// The study screens are the player's; their address is built from the course until it is typed.
	const startAction = $derived(`${resolve('/courses/[id]', { id: data.course.id })}/study?/start`);
	const exam = $derived(
		data.courseExam.date === null || data.courseExam.daysRemaining === null
			? null
			: { date: data.courseExam.date, daysRemaining: data.courseExam.daysRemaining }
	);
	const side = $derived({
		streak: data.streak,
		exam,
		progress: data.progress,
		practiceHref,
		dueCount: data.dueCount
	});
	const processingText = $derived.by(() => {
		const notice = data.processing;
		if (notice === null) return null;
		if (notice.kind === 'files') {
			return m.dashboard_processing_files({ done: notice.done, total: notice.total });
		}
		return notice.open === 1
			? m.dashboard_processing_steps_one()
			: m.dashboard_processing_steps_other({ count: notice.open });
	});
</script>

<svelte:head>
	<title>{pageTitle(data.course.title)}</title>
</svelte:head>

<!--
	The home of a course is its lesson path (12): the trail fills the page and opens at the lesson
	that is next. Beside it on a wide screen, and over it on a narrow one, the streak, the exam,
	how much of the path is passed and the way to the practice hub.
-->
{#if processingText !== null}
	<a href={processingHref} class="processing mb-6">
		<Icon name="processing" size="sm" />
		<span class="grow">{processingText}</span>
		<Icon name="arrow-right" size="sm" />
	</a>
{/if}

{#if data.path.units.length === 0}
	<EmptyState title={m.courses_overview_learner_title()} text={m.courses_overview_learner_text()}>
		{#snippet illustration()}<Illustration kind="empty" />{/snippet}
	</EmptyState>
{:else}
	<div class="home">
		<div class="strip"><PathSidePanel {...side} variant="strip" /></div>
		<div class="main">
			{#if data.notice === 'preparing'}
				<Alert tone="info" title={m.home_preparing_title()} class="notice" data-notice="preparing">
					<p>
						{data.progress.done > 0 ? m.home_preparing_more_text() : m.home_preparing_text()}
					</p>
					{#if data.mayProcess}
						<p class="notice-action">
							<Button href={processingHref} variant="secondary" size="dense" icon="processing">
								{m.home_preparing_processing()}
							</Button>
						</p>
					{/if}
				</Alert>
			{:else if data.notice === 'complete'}
				<Alert tone="success" title={m.home_complete_title()} class="notice" data-notice="complete">
					<p>{m.home_complete_text()}</p>
					<p class="notice-action">
						<Button href={practiceHref} variant="secondary" size="dense" icon="practice">
							{m.home_complete_action()}
						</Button>
					</p>
				</Alert>
			{/if}
			<PathTrail
				path={data.path}
				{startAction}
				testOutAction={startAction}
				highlight={data.opened ?? undefined}
			/>
		</div>
		<div class="panel"><PathSidePanel {...side} variant="panel" /></div>
	</div>
{/if}

<style>
	/* One line while the course is processed, for the people who build it. */
	.processing {
		display: flex;
		align-items: center;
		gap: 0.625rem;
		min-height: 2.75rem;
		padding: 0.5rem 0.875rem;
		border: 2px solid var(--line);
		border-radius: var(--radius-control);
		background-color: var(--surface-raised);
		color: var(--ink);
		font-weight: 700;
	}

	.processing:hover {
		background-color: var(--surface-sunken);
	}

	/*
	 * The path takes the width of the page. Below 1000px the side panel is a strip over it; from
	 * 1000px it is a column on the right that stays in view while the path scrolls, and grows a
	 * little with the screen.
	 */
	.home {
		display: grid;
		gap: 1.5rem;
		align-items: start;
	}

	.main {
		display: grid;
		gap: 1.5rem;
		min-width: 0;
	}

	.panel {
		display: none;
	}

	.main :global(.notice-action) {
		margin-block-start: 0.75rem;
	}

	@media (min-width: 62.5rem) {
		.home {
			grid-template-columns: minmax(0, 1fr) clamp(18rem, 24vw, 26rem);
			gap: 2.5rem;
		}

		.strip {
			display: none;
		}

		/* The column stays in view while the path scrolls. */
		.panel {
			display: block;
			position: sticky;
			inset-block-start: 1rem;
		}
	}
</style>
