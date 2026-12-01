<script lang="ts">
	import { enhance } from '$app/forms';
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type { IntroducePage } from '#lib/diagnose/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import Alert from '../Alert.svelte';
	import Button from '../Button.svelte';
	import Card from '../Card.svelte';
	import Chip from '../Chip.svelte';
	import Dialog from '../Dialog.svelte';
	import EmptyState from '../EmptyState.svelte';
	import Icon from '../Icon.svelte';
	import Illustration from '../mascot/Illustration.svelte';
	import Mascot from '../mascot/Mascot.svelte';
	import RenderedContent from '../RenderedContent.svelte';
	import PageHeader from '../PageHeader.svelte';
	import AnswerForm from './AnswerForm.svelte';
	import ModeHeader from './ModeHeader.svelte';
	import ResultShape from './ResultShape.svelte';
	import WorkedSteps from './WorkedSteps.svelte';

	interface Props {
		data: IntroducePage;
	}

	let { data }: Props = $props();

	let leaving = $state(false);
	let starting = $state<string | null>(null);
	let advancing = $state(false);
	let failed = $state(false);
	let explaining = $state<string | null>(null);
	/** Self-explanation: every step of the example in front of the learner has a principle. */
	const explained = $derived(
		data.state !== 'step' || data.step.workedSteps.every((step) => step.principle !== null)
	);
	const courseHref = $derived(resolve('/courses/[id]', { id: data.course.id }));
	const chooseHref = $derived(resolve('/courses/[id]/introduce', { id: data.course.id }));

	const levelLabel = {
		novice: () => m.introduce_level_novice(),
		intermediate: () => m.introduce_level_intermediate(),
		advanced: () => m.introduce_level_advanced()
	};
	const statusLabel = {
		unseen: () => m.introduce_status_unseen(),
		provisional: () => m.introduce_status_provisional(),
		learning: () => m.introduce_status_learning(),
		consolidating: () => m.introduce_status_consolidating(),
		mastered: () => m.introduce_status_mastered()
	};
	const stepLabel = {
		predict: () => m.introduce_step_predict(),
		example: () => m.introduce_step_example(),
		completion: () => m.introduce_step_completion(),
		faded: () => m.introduce_step_faded(),
		task: () => m.introduce_step_task()
	};

	function leave() {
		void goto(courseHref);
	}

	/** Names the principle of one step of the worked example; the page shows whether it was right. */
	async function explain(step: number, principle: string) {
		if (data.state !== 'step') return;
		explaining = `${step}:${principle}`;
		failed = false;
		try {
			const response = await fetch(`/courses/${data.course.id}/introduce/explain`, {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify({ sessionId: data.sessionId, step, principle })
			});
			if (!response.ok) failed = true;
			else await invalidateAll();
		} catch {
			failed = true;
		} finally {
			explaining = null;
		}
	}

	/** Moves to the next step, or to the end. The page loads what follows. */
	async function advance() {
		if (data.state !== 'step') return;
		advancing = true;
		failed = false;
		try {
			const response = await fetch(`/courses/${data.course.id}/introduce/advance`, {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify({ sessionId: data.sessionId })
			});
			if (!response.ok) failed = true;
			else {
				await invalidateAll();
				document.getElementById('main')?.focus();
			}
		} catch {
			failed = true;
		} finally {
			advancing = false;
		}
	}
</script>

<!--
	@component
	The introduction of one skill. The steps depend on the level of the person in that skill:
	a novice gets a prediction, two worked examples and a completion task; an intermediate
	learner a prediction and one faded example; an advanced learner the task first and the
	worked example after it. Answered steps show their verdict at once, from the check panel.
-->
<div class="screen">
	{#if data.state === 'step'}
		<ModeHeader
			mode={m.introduce_mode()}
			note={levelLabel[data.level]()}
			icon="course"
			total={data.total}
			done={data.step.position - 1}
			label={m.introduce_progress_label()}
			leaveLabel={m.introduce_leave()}
			onleave={() => (leaving = true)}
		/>
	{/if}

	<main id="main" tabindex="-1" class="content" data-wide={data.state === 'choose' || undefined}>
		{#if data.state === 'choose'}
			<PageHeader title={m.introduce_choose_title()} />
			{#if data.skills.length === 0}
				<EmptyState title={m.introduce_choose_empty_title()} text={m.introduce_choose_empty_text()}>
					{#snippet illustration()}
						<Illustration kind="empty" />
					{/snippet}
				</EmptyState>
			{:else}
				<ul class="list">
					{#each data.skills as skill (skill.id)}
						<li>
							<Card as="article">
								<div class="row">
									<ResultShape
										kind={skill.status === 'unseen' ? 'untested' : 'known'}
										label={statusLabel[skill.status]()}
									/>
									<div class="grow">
										<h2 class="skill-name">{skill.name}</h2>
										<div class="tags">
											<Chip>{statusLabel[skill.status]()}</Chip>
											{#if !skill.material}
												<Chip>{m.introduce_no_material_tag()}</Chip>
											{/if}
										</div>
										<!-- A list of names is a sentence, not a chip: it wraps inside the card. -->
										{#if !skill.ready}
											<p class="needs">
												<Icon name="info" size="sm" />
												<span>{m.introduce_needs({ skills: skill.needs.join(', ') })}</span>
											</p>
										{/if}
									</div>
									{#if skill.material && skill.status !== 'consolidating' && skill.status !== 'mastered'}
										<Button
											href={`${chooseHref}?skill=${skill.id}`}
											variant="secondary"
											aria-label={`${m.introduce_open()}: ${skill.name}`}
										>
											{m.introduce_open()}
										</Button>
									{/if}
								</div>
							</Card>
						</li>
					{/each}
				</ul>
			{/if}
			<div class="actions">
				<Button href={courseHref} variant="quiet">{m.diagnose_done_action()}</Button>
			</div>
		{:else if data.state === 'empty'}
			<EmptyState
				title={m.introduce_empty_title()}
				text={m.introduce_empty_text({ skill: data.skill.name })}
			>
				{#snippet illustration()}
					<Illustration kind="empty" />
				{/snippet}
				{#snippet action()}
					<Button href={chooseHref} variant="secondary">{m.introduce_empty_action()}</Button>
				{/snippet}
			</EmptyState>
		{:else if data.state === 'ready'}
			{@const ready = data}
			<EmptyState
				title={ready.skill.name}
				text={`${levelLabel[ready.level]()} · ${m.introduce_ready_steps({ count: ready.steps })}`}
			>
				{#snippet illustration()}
					<Mascot expression="happy" size="xl" />
				{/snippet}
				{#snippet action()}
					<div class="start">
						{#if ready.needs.length > 0}
							<Alert tone="warning">{m.introduce_needs({ skills: ready.needs.join(', ') })}</Alert>
						{/if}
						<form
							method="POST"
							action={`?/start&skill=${ready.skill.id}${ready.needs.length > 0 ? '&anyway=1' : ''}`}
							use:enhance={() => {
								starting = ready.skill.id;
								return async ({ update }) => {
									await update();
									starting = null;
								};
							}}
						>
							<Button type="submit" loading={starting === ready.skill.id}>
								{ready.needs.length > 0 ? m.introduce_anyway() : m.introduce_start_action()}
							</Button>
						</form>
					</div>
				{/snippet}
			</EmptyState>
		{:else if data.state === 'step'}
			{#key data.step.task.item.id}
				<div class="step">
					<p class="kind">{stepLabel[data.step.kind]()}</p>
					{#if data.step.kind === 'example'}
						<div class="example">
							{#if data.step.task.promptHtml}
								<RenderedContent html={data.step.task.promptHtml} lang={data.course.locale} />
							{/if}
							{#if data.step.workedSteps.length > 0}
								<Card as="section" aria-labelledby="solution">
									<h2 id="solution" class="skill-name">{m.introduce_solution()}</h2>
									<WorkedSteps
										steps={data.step.workedSteps}
										principles={data.step.principles}
										lang={data.course.locale}
										busy={explaining}
										onexplain={explain}
									/>
								</Card>
							{:else if data.step.solutionHtml}
								<Card as="section" aria-labelledby="solution">
									<h2 id="solution" class="skill-name">{m.introduce_solution()}</h2>
									<RenderedContent html={data.step.solutionHtml} lang={data.course.locale} />
								</Card>
							{/if}
						</div>
						{#if failed}<Alert tone="error">{m.introduce_failed()}</Alert>{/if}
						<div class="actions">
							<Button onclick={advance} loading={advancing} disabled={!explained} iconEnd="check">
								{data.step.position === data.total ? m.introduce_finish() : m.introduce_continue()}
							</Button>
						</div>
					{:else}
						<AnswerForm
							task={data.step.task}
							courseId={data.course.id}
							sessionId={data.sessionId}
							endpoint={`/courses/${data.course.id}/introduce/answer`}
							lang={data.course.locale}
							heading={data.skill.name}
							verdict
							last={data.step.position === data.total}
							onnext={advance}
							onresolved={data.step.hiddenSteps > 0 ? () => void invalidateAll() : undefined}
						>
							{#snippet given()}
								{#if data.state === 'step' && (data.step.workedSteps.length > 0 || data.step.hiddenSteps > 0)}
									<Card as="section" aria-labelledby="given-steps">
										<h2 id="given-steps" class="skill-name">{m.introduce_steps_title()}</h2>
										<WorkedSteps
											steps={data.step.workedSteps}
											hidden={data.step.hiddenSteps}
											lang={data.course.locale}
										/>
									</Card>
								{/if}
							{/snippet}
						</AnswerForm>
						{#if failed}<Alert tone="error">{m.introduce_failed()}</Alert>{/if}
					{/if}
				</div>
			{/key}
		{:else}
			<EmptyState
				title={m.introduce_done_title({ skill: data.skill.name })}
				text={m.introduce_done_text()}
			>
				{#snippet illustration()}
					<Mascot expression="happy" size="xl" />
				{/snippet}
				{#snippet action()}
					<Button href={courseHref}>{m.introduce_done_action()}</Button>
				{/snippet}
			</EmptyState>
		{/if}
	</main>

	<Dialog
		bind:open={leaving}
		title={m.introduce_leave_title()}
		description={m.introduce_leave_text()}
		confirmLabel={m.introduce_leave_confirm()}
		cancelLabel={m.introduce_leave_stay()}
		size="regular"
		onconfirm={leave}
	>
		<span></span>
	</Dialog>
</div>

<style>
	.screen {
		min-height: 100dvh;
		background-color: var(--accent-tint);
		color: var(--ink);
	}

	.content {
		max-width: 48rem;
		margin-inline: auto;
		padding: 2rem 1rem 8rem;
	}

	/* The list to choose from is a grid of cards as wide as the pages of the app. */
	.content[data-wide] {
		max-width: 120rem;
	}

	@media (min-width: 40rem) {
		.content[data-wide] {
			padding-inline: 1.5rem;
		}
	}

	@media (min-width: 80rem) {
		.content[data-wide] {
			padding-inline: 2.5rem;
		}
	}

	.content:focus {
		outline: none;
	}

	.list {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 24rem), 1fr));
		align-items: stretch;
		gap: 0.75rem;
		margin-top: 1.5rem;
		list-style: none;
		padding: 0;
	}

	/* The cards of one row of the grid are as high as each other. */
	.list > li {
		display: grid;
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 1rem;
	}

	.grow {
		flex: 1 1 12rem;
		min-width: 0;
	}

	.skill-name {
		font-size: 1.125rem;
		font-weight: 800;
		overflow-wrap: anywhere;
	}

	.tags {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 0.5rem;
	}

	.needs {
		display: flex;
		align-items: flex-start;
		gap: 0.375rem;
		margin-top: 0.5rem;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: var(--text-caption--line-height);
		overflow-wrap: anywhere;
	}

	.needs :global(.ui-icon) {
		flex: none;
		margin-block-start: 0.1875rem;
	}

	.start {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 1rem;
	}

	.step {
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
	}

	.kind {
		font-size: 0.875rem;
		font-weight: 800;
		color: var(--accent-text);
	}

	.example {
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
	}

	.actions {
		display: flex;
		gap: 0.75rem;
		margin-top: 1.5rem;
	}
</style>
