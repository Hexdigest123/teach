<script lang="ts">
	import { onDestroy, tick, type Snippet } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { watchAttempt } from '#lib/study/watch.ts';
	import type { AttemptState, CurrentTask } from '#lib/study/types.ts';
	import Alert from '../Alert.svelte';
	import Button from '../Button.svelte';
	import Icon from '../Icon.svelte';
	import RenderedContent from '../RenderedContent.svelte';
	import AnswerArea from '../session/AnswerArea.svelte';
	import ConfidenceInput from '../session/ConfidenceInput.svelte';
	import VerdictPanel from '../session/VerdictPanel.svelte';

	interface Props {
		task: CurrentTask;
		courseId: string;
		sessionId: string;
		/** The route that stores the answer. */
		endpoint: string;
		lang?: string;
		/** The heading of the task. */
		heading: string;
		/**
		 * With a verdict the answer is checked in front of the person, as in an introduction. Without
		 * one, as in the placement, nothing is said about the result.
		 */
		verdict?: boolean;
		last?: boolean;
		/** The answer was stored (no verdict) or the person asks for the next step (verdict). */
		onnext: () => void | Promise<void>;
		/** What the task gives besides its text, such as the shown steps of a faded example. */
		given?: Snippet;
		/** Called once when the answer has its verdict, so that the page can show what it held back. */
		onresolved?: () => void;
	}

	let {
		task,
		courseId,
		sessionId,
		endpoint,
		lang,
		heading,
		verdict = false,
		last = false,
		onnext,
		given,
		onresolved
	}: Props = $props();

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
	let confidenceInput: { focus(): void } | undefined = $state();

	const locked = $derived(attempt !== null);

	let reported = false;
	$effect(() => {
		if (attempt?.status !== 'resolved' || reported || task.attempt?.status === 'resolved') return;
		reported = true;
		onresolved?.();
	});

	function watch(next: AttemptState) {
		stopWatching?.();
		if (next.status !== 'pending') return;
		stopWatching = watchAttempt({
			courseId,
			attemptId: next.attemptId,
			onstate: (state) => (attempt = state)
		});
	}

	$effect(() => {
		if (task.attempt?.status === 'pending') watch(task.attempt);
	});
	// With the verdict in, the explanation is on its way: its job is heard on the same stream.
	$effect(() => {
		const current = attempt;
		if (!verdict || current?.status !== 'resolved') return;
		if (current.verdict.explanation?.state !== 'pending') return;
		return watchAttempt({
			courseId,
			attemptId: current.verdict.attemptId,
			kind: 'explain.attempt',
			done: (state) =>
				state.status === 'resolved' && state.verdict.explanation?.state !== 'pending',
			onstate: (state) => (attempt = state)
		});
	});
	onDestroy(() => stopWatching?.());

	async function send(skipped: boolean) {
		answerError = confidenceError = null;
		if (!skipped && answer === null) {
			answerError = m.study_answer_unreadable();
			return;
		}
		if (!skipped && confidence === null) {
			confidenceError = m.study_confidence_error();
			confidenceInput?.focus();
			return;
		}
		sending = true;
		problem = null;
		try {
			const response = await fetch(endpoint, {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify({
					sessionId,
					itemId: task.item.id,
					confidence: confidence ?? 1,
					skipped,
					answer: skipped ? undefined : answer,
					durationMs: Date.now() - startedAt
				})
			});
			if (response.status === 422) {
				answerError = m.study_answer_unreadable();
			} else if (!response.ok) {
				problem = 'failed';
			} else if (verdict) {
				attempt = (await response.json()) as AttemptState;
				watch(attempt);
			} else {
				attempt = { status: 'pending', attemptId: '' };
				await onnext();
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
		if (target.closest('button, a, summary') !== null) return;
		if (multiline && !(event.ctrlKey || event.metaKey)) return;
		if (event.shiftKey) return;
		event.preventDefault();
		void send(false);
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
	One task of the placement or of an introduction: the text, the answer input, how sure the
	person is, and "I don't know" with the same weight as submit. In the placement the answer is
	stored and the next question comes; in an introduction the verdict appears in place of the
	answer, from the same panel as in a check.
-->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="task" onkeydown={keydown}>
	<h1 class="heading">{heading}</h1>
	{#if task.promptHtml}
		<RenderedContent html={task.promptHtml} {lang} />
	{/if}
	{@render given?.()}

	<AnswerArea
		{task}
		disabled={locked}
		error={answerError}
		onchange={(value) => {
			answer = value;
		}}
	/>

	{#if !locked}
		<ConfidenceInput
			bind:this={confidenceInput}
			bind:value={confidence}
			error={confidenceError}
			disabled={sending}
		/>

		{#if problem === 'failed'}
			<Alert tone="error">{m.study_submit_failed()}</Alert>
		{:else if problem === 'offline'}
			<Alert tone="warning">{m.study_offline()}</Alert>
		{/if}

		<div class="actions">
			<Button variant="secondary" onclick={() => send(true)} disabled={sending}>
				{m.diagnose_dont_know()}
			</Button>
			<Button variant="secondary" onclick={() => send(false)} loading={sending} icon="check">
				{m.diagnose_submit()}
			</Button>
		</div>
	{:else if verdict && attempt?.status === 'pending'}
		<div class="status" role="status" aria-live="polite">
			<Icon name="loading" />
			<p>{m.study_checking()}</p>
		</div>
	{:else if verdict && attempt?.status === 'resolved'}
		<VerdictPanel verdict={attempt.verdict} {lang} {last} busy={advancing} onnext={next} />
	{/if}
</div>

<style>
	.task {
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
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
		border: 2px solid var(--accent-deep);
		border-radius: var(--radius-card);
		background-color: var(--surface-raised);
	}
</style>
