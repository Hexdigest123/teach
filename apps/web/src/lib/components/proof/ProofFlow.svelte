<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { replaceState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import type { ProofState, ProofTaskView } from '#lib/proofs/types.ts';
	import { watchAttempt } from '#lib/study/watch.ts';
	import Alert from '../Alert.svelte';
	import Button from '../Button.svelte';
	import Icon from '../Icon.svelte';
	import RenderedContent from '../RenderedContent.svelte';
	import ConfidenceInput from '../session/ConfidenceInput.svelte';
	import ProofInput from './ProofInput.svelte';
	import ProofResult from './ProofResult.svelte';
	import SelfAssessment from './SelfAssessment.svelte';

	interface Props {
		courseId: string;
		task: ProofTaskView;
		/** The state of the attempt the page was opened on. */
		initial: ProofState | null;
		/** The language of the course, for the rendered text. */
		lang?: string;
	}

	let { courseId, task, initial, lang }: Props = $props();

	const uid = $props.id();
	const startedAt = Date.now();
	const base = $derived(`/courses/${courseId}/study/proof`);

	// svelte-ignore state_referenced_locally
	let current = $state<ProofState | null>(initial);
	let text = $state('');
	let confidence = $state<1 | 2 | 3 | 4 | null>(null);
	let sending = $state(false);
	let problem = $state<'failed' | 'offline' | 'too_long' | null>(null);
	let textError = $state<string | null>(null);
	let confidenceError = $state<string | null>(null);
	let confidenceInput: { focus(): void } | undefined = $state();
	let input: HTMLTextAreaElement | null = $state(null);
	let stopWatching: (() => void) | undefined;

	function watch(next: ProofState | null) {
		stopWatching?.();
		stopWatching = undefined;
		if (next?.status !== 'waiting') return;
		stopWatching = watchAttempt<ProofState>({
			courseId,
			attemptId: next.attemptId,
			kind: 'proof.assess',
			path: `${base}/attempt/${next.attemptId}`,
			done: (next) => next.status === 'resolved',
			onstate: (next) => {
				current = next;
				void focusHeading();
			}
		});
	}

	// A proof that was left while its assessments ran is waited for again.
	$effect(() => {
		if (initial?.status === 'waiting') watch(initial);
	});
	onDestroy(() => stopWatching?.());

	async function focusHeading() {
		await tick();
		document.getElementById(`${uid}-focus`)?.focus();
	}

	async function post(url: string, body: unknown): Promise<ProofState | 422 | null> {
		const response = await fetch(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify(body)
		});
		if (response.status === 422) return 422;
		if (!response.ok) return null;
		return (await response.json()) as ProofState;
	}

	async function submit() {
		textError = confidenceError = null;
		if (text.trim() === '') {
			textError = m.proofs_answer_empty();
			input?.focus();
			return;
		}
		if (confidence === null) {
			confidenceError = m.study_confidence_error();
			confidenceInput?.focus();
			return;
		}
		sending = true;
		problem = null;
		try {
			const next = await post(`${base}/${task.id}/answer`, {
				text,
				confidence,
				durationMs: Date.now() - startedAt
			});
			if (next === 422) problem = 'too_long';
			else if (next === null) problem = 'failed';
			else {
				current = next;
				void replaceState(
					resolve('/courses/[id]/study/proof/[itemId]/[attemptId]', {
						id: courseId,
						itemId: task.id,
						attemptId: next.attemptId
					}),
					{}
				);
				await focusHeading();
			}
		} catch {
			problem = 'offline';
		} finally {
			sending = false;
		}
	}

	async function assess(ticked: string[]) {
		if (current === null || current.status !== 'self') return;
		sending = true;
		problem = null;
		try {
			const next = await post(`${base}/attempt/${current.attemptId}`, { ticked });
			if (next === null || next === 422) problem = 'failed';
			else {
				current = next;
				watch(next);
				await focusHeading();
			}
		} catch {
			problem = 'offline';
		} finally {
			sending = false;
		}
	}

	function again() {
		current = null;
		text = '';
		confidence = null;
		void replaceState(
			resolve('/courses/[id]/study/proof/[itemId]', { id: courseId, itemId: task.id }),
			{}
		);
	}
</script>

<!--
	@component
	One free-text proof from the first line to the result. The person writes it and says how sure
	they are; the reference proof and the rubric then appear and the person ticks what they met;
	only then does the AI assessment, two independent ones, come into view.
-->
<div class="flow">
	<h2 class="heading" id="{uid}-focus" tabindex="-1">{m.proofs_task_heading()}</h2>
	<RenderedContent html={task.promptHtml} {lang} />

	{#if current === null}
		<ProofInput bind:value={text} bind:ref={input} error={textError} disabled={sending} />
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
		{:else if problem === 'too_long'}
			<Alert tone="error">{m.proofs_too_long()}</Alert>
		{/if}
		<div class="actions">
			<Button onclick={submit} loading={sending} icon="check">{m.proofs_submit()}</Button>
		</div>
	{:else}
		<ProofInput value={current.answer} readonly label={m.proofs_your_proof()} />
		{#if current.referenceHtml}
			<section class="reference" aria-labelledby="{uid}-reference">
				<h2 id="{uid}-reference" class="subheading">{m.study_reference()}</h2>
				<RenderedContent html={current.referenceHtml} {lang} />
			</section>
		{/if}

		{#if current.status === 'self'}
			{#if problem}
				<Alert tone={problem === 'offline' ? 'warning' : 'error'}>
					{problem === 'offline' ? m.study_offline() : m.proofs_self_failed()}
				</Alert>
			{/if}
			<SelfAssessment criteria={current.criteria} busy={sending} onsubmit={assess} />
		{:else if current.status === 'waiting'}
			<div class="status" role="status" aria-live="polite">
				<Icon name="loading" />
				<div>
					<p class="checking">{m.proofs_waiting()}</p>
					<p class="slow">{m.study_checking_slow()}</p>
				</div>
			</div>
		{:else}
			<ProofResult result={current} id="{uid}-result" />
			<div class="actions">
				<Button onclick={again} icon="refresh">{m.proofs_again()}</Button>
			</div>
		{/if}
	{/if}
</div>

<style>
	.flow {
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
	}

	.heading {
		font-size: 0.875rem;
		font-weight: 700;
		color: var(--ink-muted);
	}

	.heading:focus {
		outline: none;
	}

	.subheading {
		margin-bottom: 0.5rem;
		font-size: 1rem;
		font-weight: 700;
	}

	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 1rem;
	}

	.status {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 1rem 1.25rem;
		border: 2px solid var(--check-deep);
		border-radius: var(--radius-card);
		background-color: var(--surface-raised);
	}

	.checking {
		font-weight: 700;
	}

	.slow {
		color: var(--ink-muted);
		font-size: 0.875rem;
	}
</style>
