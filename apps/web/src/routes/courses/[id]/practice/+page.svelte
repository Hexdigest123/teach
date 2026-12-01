<script lang="ts">
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Alert from '#lib/components/Alert.svelte';
	import Button from '#lib/components/Button.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Input from '#lib/components/Input.svelte';
	import Illustration from '#lib/components/mascot/Illustration.svelte';
	import StatusNode from '#lib/components/progress/StatusNode.svelte';
	import { dueText, nextText } from '#lib/game-text.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const home = $derived(resolve('/courses/[id]', { id: data.course.id }));
	// The study screens are the player's; their address is built from the course until it is typed.
	const startAction = $derived(`${home}/study?/start`);
	const skillHref = (id: string) =>
		resolve('/courses/[id]/skills/[skillId]', { id: data.course.id, skillId: id });
	const nothingDue = $derived(data.dueCount === 0);
	const proofsHref = $derived(resolve('/courses/[id]/study/proof', { id: data.course.id }));
</script>

<svelte:head>
	<title>
		{pageTitle(m.progress_page_title({ course: data.course.title, page: m.home_practice_title() }))}
	</title>
</svelte:head>

<!--
	The practice hub (12): one session over every skill that is due for review, exam mode and the
	proofs for the exam across the course, and the skills that are done, each leading to its page,
	where its own practice starts. The weakest come first.
-->
<div class="hub">
	<div class="aside">
		<section class="due" aria-labelledby="due-heading">
			<h2 id="due-heading" class="text-heading">{m.home_practice_due_heading()}</h2>
			<p class="intro">{m.home_practice_intro()}</p>
			{#if data.nothingDue}
				<Alert>{m.fix_practice_nothing_left()}</Alert>
			{/if}
			{#if nothingDue}
				<p class="line" id="due-none">
					<Icon name="check" size="sm" />
					<span>
						{m.home_practice_due_none()}
						{#if data.nextInDays !== null}
							<span class="block text-ink-muted">{nextText(data.nextInDays)}</span>
						{/if}
					</span>
				</p>
			{:else}
				<p class="line"><Icon name="clock" size="sm" />{dueText(data.dueCount, data.dueMinutes)}</p>
			{/if}
			<form method="POST" action={startAction} class="start">
				<Input type="hidden" name="kind" value="review-due" />
				<Button
					type="submit"
					icon="practice"
					fullWidth
					disabled={nothingDue}
					aria-describedby={nothingDue ? 'due-none' : undefined}
				>
					{m.home_practice_due_action()}
				</Button>
			</form>
		</section>

		<section class="exam" aria-labelledby="exam-heading">
			<h2 id="exam-heading" class="text-heading">
				{m.practice_start_exam()}
				{#if data.exam.near}
					<Chip tone="check" icon="calendar">{m.practice_start_exam_near()}</Chip>
				{/if}
			</h2>
			<p class="intro">{m.fix_practice_exam_text()}</p>
			<form method="POST" action={startAction}>
				<Input type="hidden" name="kind" value="exam" />
				<Button
					type="submit"
					variant={data.exam.near ? 'primary' : 'secondary'}
					icon="shield"
					disabled={!data.exam.available}
				>
					{m.practice_start_exam_action()}
				</Button>
			</form>
			{#if data.proofs > 0}
				<p class="intro">{m.study_start_proofs_count({ count: data.proofs })}</p>
				<div>
					<Button variant="secondary" icon="file" href={proofsHref}>
						{m.study_start_proofs_action()}
					</Button>
				</div>
			{/if}
		</section>
	</div>

	<section class="strengthen" aria-labelledby="strengthen-heading">
		<h2 id="strengthen-heading" class="text-heading">{m.home_practice_strengthen_heading()}</h2>
		{#if data.strengthen.length === 0}
			<EmptyState
				title={m.home_practice_strengthen_heading()}
				text={m.home_practice_strengthen_empty()}
				headingLevel={3}
				compact
				class="mt-4"
			>
				{#snippet illustration()}<Illustration kind="empty" />{/snippet}
				{#snippet action()}
					<Button href={home} variant="secondary" icon="view-path">
						{m.home_practice_to_path()}
					</Button>
				{/snippet}
			</EmptyState>
		{:else}
			<p class="mt-1 text-ink-muted">{m.home_practice_strengthen_text()}</p>
			<ul class="skills">
				{#each data.strengthen as skill (skill.id)}
					<li>
						<a class="skill" href={skillHref(skill.id)}>
							<span class="text">
								<span class="name">{skill.name}</span>
								<StatusNode status={skill.status} fragile={skill.fragile} size="sm" word />
							</span>
							<span class="go" aria-hidden="true"><Icon name="arrow-right" size="sm" /></span>
						</a>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</div>

<style>
	/*
	 * One column on a phone; from 1000px the session over the due skills on the left and the done
	 * skills beside it, in as many columns as the width holds.
	 */
	.hub {
		display: grid;
		gap: 2rem;
		align-items: start;
	}

	@media (min-width: 62.5rem) {
		.hub {
			grid-template-columns: clamp(18rem, 28vw, 28rem) minmax(0, 1fr);
			gap: 2.5rem;
		}

		.aside {
			position: sticky;
			inset-block-start: 1rem;
		}
	}

	.aside {
		display: grid;
		gap: 1.5rem;
		align-content: start;
	}

	/* Exam mode and the proofs: preparation for the exam across the whole course. */
	.exam {
		display: grid;
		gap: 0.75rem;
		justify-items: start;
		padding: 1.5rem;
		border: 2px solid var(--line);
		border-radius: var(--radius-sheet);
		background-color: var(--surface-raised);
	}

	.exam h2 {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}

	/* The session over the due skills: a card in the colour of the course. */
	.due {
		display: grid;
		gap: 0.75rem;
		padding: 1.5rem;
		border: 2px solid var(--course-deep);
		border-block-end-width: 5px;
		border-radius: var(--radius-sheet);
		background-color: var(--course-tint);
	}

	.intro {
		color: var(--ink-muted);
	}

	.line {
		display: flex;
		align-items: flex-start;
		gap: 0.5rem;
		font-size: 1.0625rem;
		font-weight: 700;
	}

	.line :global(svg) {
		flex: none;
		margin-block-start: 0.25rem;
	}

	.start {
		margin-block-start: 0.5rem;
	}

	.start :global(button) {
		min-height: 3.5rem;
		font-size: 1.125rem;
	}

	.skills {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 17rem), 1fr));
		gap: 0.75rem;
		margin-block-start: 1rem;
	}

	.skill {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		height: 100%;
		padding: 0.875rem 1rem;
		border: 2px solid var(--line);
		border-block-end-width: 4px;
		border-radius: var(--radius-control);
		background-color: var(--surface-raised);
		color: var(--ink);
	}

	.skill:hover {
		background-color: var(--surface-sunken);
	}

	.text {
		display: grid;
		flex: 1;
		gap: 0.375rem;
		min-width: 0;
		font-size: var(--text-caption);
	}

	.name {
		font-size: 1rem;
		font-weight: 700;
	}

	.go {
		flex: none;
		color: var(--ink-muted);
	}
</style>
