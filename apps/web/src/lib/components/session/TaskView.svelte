<script lang="ts">
	import { resolve } from '$app/paths';
	import { handwritingKindOf } from '@teach/handwriting/kind';
	import { onDestroy, tick } from 'svelte';
	import { flyXpChip } from '#lib/motion/xp-chip.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { watchAttempt } from '#lib/study/watch.ts';
	import type { GameMode } from '@teach/core';
	import type { AttemptState, CurrentTask, HintState, StudyMode } from '#lib/study/types.ts';
	import Alert from '../Alert.svelte';
	import Button from '../Button.svelte';
	import Icon from '../Icon.svelte';
	import RenderedContent from '../RenderedContent.svelte';

	import AnswerArea from './AnswerArea.svelte';
	import ConfidenceInput from './ConfidenceInput.svelte';
	import HintLadder from './HintLadder.svelte';
	import TutorPanel from './TutorPanel.svelte';
	import VerdictPanel from './VerdictPanel.svelte';

	interface Props {
		task: CurrentTask;
		courseId: string;
		sessionId: string;
		/** Check has no help at all; practice has the hint ladder and the tutor. */
		mode?: StudyMode;
		/** The language of the course, for the rendered task text. */
		lang?: string;
		last?: boolean;
		/** Moves on to the next task; the page loads it. */
		onnext: () => void | Promise<void>;
		/** The answer was stored: the progress counts it before the page data does. */
		onanswered?: () => void;
		/** The game elements setting, which decides whether the XP chip flies. */
		gameMode?: GameMode;
		/** The verdict is final and earned this many XP: the counter shows them before the page data does. */
		onxp?: (amount: number) => void;
	}

	let {
		task,
		courseId,
		sessionId,
		mode = 'check',
		lang,
		last = false,
		onnext,
		onanswered,
		gameMode = 'full',
		onxp
	}: Props = $props();

	const uid = $props.id();
	const startedAt = Date.now();

	// The task is keyed by its item: a new task is a new component, so the first value is the one.
	// svelte-ignore state_referenced_locally
	let attempt = $state<AttemptState | null>(task.attempt);
	let answer = $state<unknown>(null);
	let confidence = $state<1 | 2 | 3 | 4 | null>(null);
	let sending = $state(false);
	let advancing = $state(false);
	let problem = $state<'failed' | 'offline' | null>(null);
	let answerError = $state<string | null>(null);
	let confidenceError = $state<string | null>(null);
	let stopWatching: (() => void) | undefined;
	// svelte-ignore state_referenced_locally
	let hints = $state<HintState | null>(task.hints);
	let hintBusy = $state(false);
	let hintFailed = $state(false);
	let tutor: { requestHint(): Promise<void> } | undefined = $state();
	const practice = $derived(mode === 'practice');
	let confidenceInput: { focus(): void } | undefined = $state();

	const locked = $derived(attempt !== null);
	const tutorBefore = $derived(!locked && practice && hints !== null);
	const tutorAfter = $derived(
		practice &&
			attempt?.status === 'resolved' &&
			!attempt.verdict.skipped &&
			(attempt.verdict.outcome === 'incorrect' || attempt.verdict.outcome === 'partial')
	);
	const layoutKind = $derived(task.item.layout.kind);
	const photoLink = $derived(
		handwritingKindOf(task.item.layout) === null
			? null
			: `${resolve('/courses/[id]/study/photo', { id: courseId })}?session=${sessionId}`
	);
	const checkingText = $derived(
		layoutKind === 'code'
			? m.study_checking_tests()
			: layoutKind === 'choice' || layoutKind === 'ordering' || layoutKind === 'gaps'
				? m.study_checking_key()
				: m.study_checking_cas()
	);

	/** A verdict that arrived in front of the person is final: its XP goes to the counter. */
	function settled(state: AttemptState) {
		if (state.status !== 'resolved' || state.verdict.xp <= 0) return;
		onxp?.(state.verdict.xp);
		void flyXpChip({
			amount: state.verdict.xp,
			mode: gameMode,
			small: state.verdict.outcome !== 'correct'
		});
	}

	function watch(next: AttemptState) {
		stopWatching?.();
		if (next.status !== 'pending') return;
		stopWatching = watchAttempt({
			courseId,
			attemptId: next.attemptId,
			onstate: (state) => {
				attempt = state;
				settled(state);
			}
		});
	}

	// A task that was left while its check was queued is waited for again.
	$effect(() => {
		if (task.attempt?.status === 'pending') watch(task.attempt);
	});
	// With the verdict in, the explanation is on its way: its job is heard on the same stream.
	$effect(() => {
		const current = attempt;
		if (current?.status !== 'resolved' || current.verdict.explanation?.state !== 'pending') return;
		const stop = watchAttempt({
			courseId,
			attemptId: current.verdict.attemptId,
			kind: 'explain.attempt',
			done: (state) =>
				state.status === 'resolved' && state.verdict.explanation?.state !== 'pending',
			onstate: (state) => (attempt = state)
		});
		return stop;
	});
	onDestroy(() => stopWatching?.());

	async function send(skipped: boolean) {
		answerError = confidenceError = null;
		if (!skipped && answer === null) {
			answerError = m.study_answer_unreadable();
			return;
		}
		if (!skipped && !practice && confidence === null) {
			confidenceError = m.study_confidence_error();
			confidenceInput?.focus();
			return;
		}
		sending = true;
		problem = null;
		try {
			const response = await fetch(`/courses/${courseId}/study/answer`, {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify({
					sessionId,
					itemId: task.item.id,
					...(practice ? {} : { confidence: confidence ?? 1 }),
					skipped,
					answer: skipped ? undefined : answer,
					durationMs: Date.now() - startedAt
				})
			});
			if (response.status === 422) {
				answerError = m.study_answer_unreadable();
			} else if (!response.ok) {
				problem = 'failed';
			} else {
				attempt = (await response.json()) as AttemptState;
				onanswered?.();
				settled(attempt);
				watch(attempt);
			}
		} catch {
			// The answer stays in the input. It is sent again when the connection returns.
			problem = 'offline';
			window.addEventListener('online', () => void send(skipped), { once: true });
		} finally {
			sending = false;
		}
	}

	/** Enter sends, except where it belongs to the input: a code editor or a text area uses Ctrl+Enter. */
	function keydown(event: KeyboardEvent) {
		if (event.key !== 'Enter' || event.isComposing || locked || sending) return;
		const target = event.target as HTMLElement;
		const multiline = target.closest('.cm-editor, textarea') !== null;
		const button = target.closest('button, a, summary') !== null;
		if (button) return;
		if (multiline && !(event.ctrlKey || event.metaKey)) return;
		if (event.shiftKey) return;
		event.preventDefault();
		void send(false);
	}

	/** Takes the next rung. Where the author wrote no hint for it, the tutor writes it. */
	async function takeHint() {
		hintBusy = true;
		hintFailed = false;
		try {
			const response = await fetch(`/courses/${courseId}/study/hint`, {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify({ sessionId, itemId: task.item.id })
			});
			if (!response.ok) {
				hintFailed = true;
				return;
			}
			hints = ((await response.json()) as { hints: HintState }).hints;
			const newest = hints.given.at(-1);
			if (newest && newest.html === null && newest.rung < 4) await tutor?.requestHint();
		} catch {
			hintFailed = true;
		} finally {
			hintBusy = false;
		}
	}

	async function next() {
		advancing = true;
		await onnext();
		advancing = false;
		await tick();
	}
</script>

<!--
	@component
	One task of a check: the task text, the answer input, the confidence, and then, in the place
	of the answer, the verdict. The topic is not shown: a check names no skill. In practice the
	tutor sits to the right of the task on a wide screen and below it on a narrow one.
-->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="task" class:split={practice} onkeydown={keydown}>
	<div class="work">
		<h1 class="heading">{m.study_task_heading({ position: task.position })}</h1>
		{#if task.promptHtml}
			<RenderedContent html={task.promptHtml} {lang} />
		{/if}

		<AnswerArea
			{task}
			disabled={locked}
			error={answerError}
			onchange={(value) => {
				answer = value;
			}}
		/>

		{#if !locked && photoLink}
			<div class="photo-link">
				<Button variant="quiet" icon="camera" href={photoLink}>{m.handwriting_task_link()}</Button>
			</div>
		{/if}

		{#if !locked}
			{#if practice && hints}
				<HintLadder {hints} busy={hintBusy} failed={hintFailed} {lang} ontake={takeHint} />
			{:else if !practice}
				<ConfidenceInput
					bind:this={confidenceInput}
					bind:value={confidence}
					error={confidenceError}
					disabled={sending}
				/>
			{/if}

			{#if problem === 'failed'}
				<Alert tone="error">{m.study_submit_failed()}</Alert>
			{:else if problem === 'offline'}
				<Alert tone="warning">{m.study_offline()}</Alert>
			{/if}

			<div class="actions">
				<Button variant="secondary" onclick={() => send(true)} disabled={sending}>
					{m.study_skip()}
				</Button>
				<Button onclick={() => send(false)} loading={sending} icon="check">
					{m.study_submit()}
				</Button>
			</div>
		{:else if attempt?.status === 'pending'}
			<div class="status" role="status" aria-live="polite" id="{uid}-status">
				<Icon name="loading" />
				<div>
					<p class="checking">{checkingText}</p>
					<p class="slow">{m.study_checking_slow()}</p>
					{#if attempt.next?.kind === 'relearn_if_wrong'}<p>
							{m.study_next_relearn_if_wrong()}
						</p>{/if}
				</div>
			</div>
		{:else if attempt?.status === 'resolved'}
			<VerdictPanel
				verdict={attempt.verdict}
				{lang}
				{last}
				{courseId}
				{practice}
				busy={advancing}
				onnext={next}
			/>
		{/if}
	</div>

	{#if tutorBefore}
		<div class="side">
			<TutorPanel bind:this={tutor} {courseId} {sessionId} itemId={task.item.id} {lang} />
		</div>
	{:else if tutorAfter && attempt?.status === 'resolved'}
		<!-- After a wrong answer the tutor works from the line the verifier found wrong. -->
		<div class="side">
			<TutorPanel
				{courseId}
				{sessionId}
				itemId={task.item.id}
				{lang}
				fromStep={attempt.verdict.source === null ? null : attempt.verdict.firstErrorStep}
			/>
		</div>
	{/if}
</div>

<style>
	.photo-link {
		display: flex;
	}

	.task,
	.work {
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
	}

	/* Wide enough for two columns: the task on the left, the tutor beside it, in view while the task scrolls. */
	@media (min-width: 60rem) {
		.task.split {
			display: grid;
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
			gap: 2rem;
		}

		/* The tutor takes as much room as the task, but no more than fits below the header band, so the question box is in view before the page scrolls. */
		.split .side :global(.tutor) {
			position: sticky;
			top: 1rem;
			box-sizing: border-box;
			height: min(100%, calc(100dvh - 10rem));
			min-height: min(24rem, calc(100dvh - 10rem));
		}

		.split .side :global(.ask) {
			margin-top: auto;
		}

		.split .side :global(.log) {
			flex: 1 1 auto;
			min-height: 0;
			max-height: none;
		}
	}

	.heading {
		font-size: 0.875rem;
		font-weight: 700;
		color: var(--ink-muted);
	}

	.actions {
		display: flex;
		justify-content: space-between;
		gap: 1rem;
	}

	.status {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 1rem 1.25rem;
		border: 2px solid var(--mode-deep, var(--check-deep));
		border-radius: var(--radius-card);
		background-color: var(--surface-raised);
		color: var(--ink);
	}

	.checking {
		font-weight: 700;
	}

	.slow {
		color: var(--ink-muted);
		font-size: 0.875rem;
	}
</style>
