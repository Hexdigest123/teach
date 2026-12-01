<script lang="ts">
	import { enhance } from '$app/forms';
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { navigating } from '$app/state';
	import { onDestroy } from 'svelte';
	import type { DiagnosePage } from '#lib/diagnose/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { watchAttempt } from '#lib/study/watch.ts';
	import Alert from '../Alert.svelte';
	import Button from '../Button.svelte';
	import Card from '../Card.svelte';
	import Chip from '../Chip.svelte';
	import Dialog from '../Dialog.svelte';
	import EmptyState from '../EmptyState.svelte';
	import Icon from '../Icon.svelte';
	import Illustration from '../mascot/Illustration.svelte';
	import Mascot from '../mascot/Mascot.svelte';
	import Skeleton from '../Skeleton.svelte';
	import AnswerForm from './AnswerForm.svelte';
	import DiagnoseReview from './DiagnoseReview.svelte';
	import ModeHeader from './ModeHeader.svelte';
	import ResultShape from './ResultShape.svelte';

	interface Props {
		data: DiagnosePage;
		/** The form actions of the page ran and failed. */
		failed?: boolean;
	}

	let { data, failed = false }: Props = $props();

	let leaving = $state(false);
	let busy = $state<'start' | 'skip' | 'stop' | 'confirm' | 'reviewed' | null>(null);
	const loadingNext = $derived(navigating.to !== null);
	const courseHref = $derived(resolve('/courses/[id]', { id: data.course.id }));

	function leave() {
		void goto(courseHref);
	}

	async function next() {
		await invalidateAll();
		document.getElementById('main')?.focus();
	}

	let stopWatching: (() => void) | undefined;
	$effect(() => {
		stopWatching?.();
		if (data.state !== 'waiting') return;
		stopWatching = watchAttempt({
			courseId: data.course.id,
			attemptId: data.attemptId,
			onstate: (state) => {
				if (state.status === 'resolved') void invalidateAll();
			}
		});
	});
	onDestroy(() => stopWatching?.());

	/** A form that runs one of the page's actions and reloads the page. */
	const run = (name: NonNullable<typeof busy>) => () => {
		busy = name;
		return async ({ update }: { update: () => Promise<void> }) => {
			await update();
			busy = null;
		};
	};

	const groups = $derived(
		data.state === 'result'
			? ([
					{ kind: 'known', title: m.diagnose_group_known(), skills: data.known },
					{ kind: 'notKnown', title: m.diagnose_group_not_known(), skills: data.notKnown },
					{ kind: 'untested', title: m.diagnose_group_untested(), skills: data.untested }
				] as const)
			: []
	);
</script>

<!--
	@component
	The placement. The start has the one large mascot of a study flow; a question is the session
	player with "I don't know" next to submit and no verdict; at the end, where the policy asks for
	it, the answered questions come back with their solutions; the result is flat: three groups
	drawn as node shapes, and no score.
-->
<div class="screen">
	{#if data.state === 'probe'}
		<ModeHeader
			mode={m.diagnose_mode()}
			note={m.diagnose_mode_note()}
			icon="search"
			total={data.max}
			done={data.answered}
			label={m.diagnose_progress_label()}
			leaveLabel={m.diagnose_leave()}
			onleave={() => (leaving = true)}
		/>
	{/if}

	<main id="main" tabindex="-1" class="content">
		{#if data.state === 'empty'}
			<EmptyState title={m.diagnose_empty_title()} text={m.diagnose_empty_text()}>
				{#snippet illustration()}
					<Illustration kind="empty" />
				{/snippet}
				{#snippet action()}
					<Button href={courseHref} variant="secondary">{m.diagnose_done_action()}</Button>
				{/snippet}
			</EmptyState>
		{:else if data.state === 'start'}
			<EmptyState
				title={m.diagnose_start_title()}
				text={m.diagnose_start_text({ count: data.max })}
			>
				{#snippet illustration()}
					<Mascot expression="happy" size="xl" />
				{/snippet}
				{#snippet action()}
					<div class="start">
						{#if data.skipped}
							<Alert tone="info">{m.diagnose_skipped_note()}</Alert>
						{/if}
						{#if failed}<Alert tone="error">{m.diagnose_failed()}</Alert>{/if}
						<div class="actions">
							<form method="POST" action="?/start" use:enhance={run('start')}>
								<Button type="submit" loading={busy === 'start'} icon="search">
									{m.diagnose_start_action()}
								</Button>
							</form>
							{#if !data.skipped}
								<form method="POST" action="?/skip" use:enhance={run('skip')}>
									<Button type="submit" variant="secondary" loading={busy === 'skip'}>
										{m.diagnose_start_skip()}
									</Button>
								</form>
							{/if}
						</div>
					</div>
				{/snippet}
			</EmptyState>
		{:else if data.state === 'probe'}
			{#if loadingNext}
				<div class="skeleton" aria-busy="true" aria-label={m.study_loading()}>
					<Skeleton variant="line" width="40%" />
					<Skeleton variant="block" height="6rem" />
					<Skeleton variant="block" height="4rem" />
				</div>
			{:else}
				{#key data.current.item.id}
					<AnswerForm
						task={data.current}
						courseId={data.course.id}
						sessionId={data.sessionId}
						endpoint={`/courses/${data.course.id}/diagnose/answer`}
						lang={data.course.locale}
						heading={m.diagnose_probe_heading({ position: data.current.position })}
						onnext={next}
					/>
				{/key}
				{#if data.answered > 0}
					<form class="stop" method="POST" action="?/stop" use:enhance={run('stop')}>
						<Button type="submit" variant="quiet" loading={busy === 'stop'}>
							{m.diagnose_stop()}
						</Button>
					</form>
				{/if}
			{/if}
		{:else if data.state === 'waiting'}
			<EmptyState title={m.diagnose_waiting_title()} text={m.diagnose_waiting_text()}>
				{#snippet illustration()}
					<Icon name="loading" size="xl" />
				{/snippet}
			</EmptyState>
		{:else if data.state === 'review'}
			<h1 class="text-display">{m.diagnose_review_title()}</h1>
			{#if failed}<Alert tone="error">{m.diagnose_failed()}</Alert>{/if}
			<DiagnoseReview entries={data.entries} lang={data.course.locale} />
			<div class="actions result-actions">
				<form method="POST" action="?/reviewed" use:enhance={run('reviewed')}>
					<Button type="submit" loading={busy === 'reviewed'} icon="arrow-right">
						{m.diagnose_review_continue()}
					</Button>
				</form>
			</div>
		{:else}
			<h1 class="text-display">{m.diagnose_result_title()}</h1>
			<p class="count">{m.diagnose_result_count({ count: data.probes })}</p>
			{#if failed}<Alert tone="error">{m.diagnose_failed()}</Alert>{/if}
			<div class="groups">
				{#each groups as group (group.kind)}
					<Card as="section" aria-labelledby="group-{group.kind}">
						<h2 id="group-{group.kind}" class="group-title">
							{group.title}
							<span class="group-count">{group.skills.length}</span>
						</h2>
						{#if group.skills.length === 0}
							<p class="empty">{m.diagnose_group_empty()}</p>
						{:else}
							<ul class="skills">
								{#each group.skills as skill (skill.id)}
									<li class="skill">
										<ResultShape kind={group.kind} label={group.title} />
										<span class="name">{skill.name}</span>
										{#if skill.inferred}
											<Chip>{m.diagnose_tag_inferred()}</Chip>
										{/if}
										{#if skill.fragile}
											<Chip>{m.diagnose_tag_fragile()}</Chip>
										{/if}
										{#if skill.uncertain}
											<Chip>{m.diagnose_tag_uncertain()}</Chip>
										{/if}
										{#each skill.misconceptionNames as name (name)}
											<Chip>{m.diagnose_tag_misconception_named({ name })}</Chip>
										{:else}
											{#if skill.misconception}
												<Chip>{m.diagnose_tag_misconception()}</Chip>
											{/if}
										{/each}
									</li>
								{/each}
							</ul>
						{/if}
					</Card>
				{/each}
			</div>
			<div class="actions result-actions">
				{#if data.confirmable > 0}
					<form method="POST" action="?/confirm" use:enhance={run('confirm')}>
						<Button type="submit" loading={busy === 'confirm'} icon="check">
							{m.diagnose_confirm_action({ count: data.confirmable })}
						</Button>
					</form>
				{/if}
				<Button href={courseHref} variant="secondary">{m.diagnose_done_action()}</Button>
			</div>
		{/if}
	</main>

	<Dialog
		bind:open={leaving}
		title={m.diagnose_leave_title()}
		description={m.diagnose_leave_text()}
		confirmLabel={m.diagnose_leave_confirm()}
		cancelLabel={m.diagnose_leave_stay()}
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

	.content:focus {
		outline: none;
	}

	.skeleton {
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
	}

	.start {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		align-items: center;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
		justify-content: center;
	}

	.result-actions {
		margin-top: 2rem;
		justify-content: flex-start;
	}

	.stop {
		margin-top: 2rem;
	}

	.count {
		margin-top: 0.5rem;
		color: var(--ink-muted);
	}

	.groups {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		margin-top: 1.5rem;
	}

	.group-title {
		display: flex;
		align-items: baseline;
		gap: 0.5rem;
		font-size: 1.125rem;
		font-weight: 800;
	}

	.group-count {
		color: var(--ink-muted);
		font-variant-numeric: tabular-nums;
	}

	.empty {
		margin-top: 0.75rem;
		color: var(--ink-muted);
	}

	.skills {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		margin-top: 0.75rem;
		list-style: none;
		padding: 0;
	}

	.skill {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 0.75rem;
	}

	.name {
		font-weight: 700;
	}
</style>
