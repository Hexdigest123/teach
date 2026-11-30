<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onDestroy } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { CaptureView } from '#lib/handwriting/types.ts';
	import { watchAttempt } from '#lib/study/watch.ts';
	import type { AttemptState, CurrentTask } from '#lib/study/types.ts';
	import Alert from '../Alert.svelte';
	import Button from '../Button.svelte';
	import ErrorState from '../ErrorState.svelte';
	import Icon from '../Icon.svelte';
	import RenderedContent from '../RenderedContent.svelte';
	import ConfidenceInput from '../session/ConfidenceInput.svelte';
	import VerdictPanel from '../session/VerdictPanel.svelte';
	import ConfirmInput from './ConfirmInput.svelte';
	import PhotoCapture from './PhotoCapture.svelte';
	import PhotoPages from './PhotoPages.svelte';
	import Uncertain from './Uncertain.svelte';

	interface Props {
		courseId: string;
		sessionId: string;
		lang?: string;
		task: CurrentTask;
		/** The capture that the person started before, if there is one. */
		capture: CaptureView | null;
		last: boolean;
	}

	let { courseId, sessionId, lang, task, capture: initial, last }: Props = $props();

	// svelte-ignore state_referenced_locally
	let capture = $state<CaptureView | null>(initial);
	let attempt = $state<AttemptState | null>(null);
	let answer = $state<unknown>(null);
	let confidence = $state<1 | 2 | 3 | 4 | null>(null);
	let confidenceError = $state<string | null>(null);
	let answerError = $state<string | null>(null);
	let confirming = $state(false);
	let problem = $state<'failed' | 'offline' | null>(null);
	let active = $state<string | null>(null);
	let retaking = $state(false);
	let confidenceInput: { focus(): void } | undefined = $state();
	const startedAt = Date.now();

	let stop: (() => void) | undefined;
	onDestroy(() => stop?.());

	/** Waits for the reading: the event of its job, and a slow poll beside it. */
	function waitForReading(view: CaptureView) {
		stop?.();
		if (view.status !== 'pending') return;
		let ended = false;
		const read = async () => {
			if (ended) return;
			try {
				const response = await fetch(`/courses/${courseId}/study/photo/${view.captureId}`, {
					headers: { accept: 'application/json' }
				});
				if (!response.ok || ended) return;
				const next = (await response.json()) as CaptureView;
				if (next.status !== 'pending') {
					end();
					capture = next;
				}
			} catch {
				// The next event or poll tries again.
			}
		};
		let source: EventSource | undefined;
		try {
			source = new EventSource('/events');
			const heard = (event: MessageEvent<string>) => {
				try {
					const body = JSON.parse(event.data) as { data?: { kind?: string; entityId?: string } };
					if (
						body.data?.kind === 'handwriting.transcribe' &&
						body.data.entityId === view.captureId
					) {
						void read();
					}
				} catch {
					// Not an event of ours.
				}
			};
			source.addEventListener('job.succeeded', heard);
			source.addEventListener('job.failed', heard);
		} catch {
			source = undefined;
		}
		const timer = setInterval(() => void read(), 2000);
		function end() {
			ended = true;
			clearInterval(timer);
			source?.close();
		}
		stop = end;
	}

	$effect(() => {
		if (capture && !retaking) waitForReading(capture);
	});

	function uploaded(view: CaptureView) {
		retaking = false;
		answer = null;
		attempt = null;
		capture = view;
	}

	async function retry() {
		if (!capture) return;
		problem = null;
		try {
			const response = await fetch(`/courses/${courseId}/study/photo/${capture.captureId}/retry`, {
				method: 'POST',
				headers: { accept: 'application/json' }
			});
			if (!response.ok) problem = 'failed';
			else capture = (await response.json()) as CaptureView;
		} catch {
			problem = 'offline';
		}
	}

	function watch(next: AttemptState) {
		stop?.();
		if (next.status !== 'pending') return;
		stop = watchAttempt({
			courseId,
			attemptId: next.attemptId,
			onstate: (state) => (attempt = state)
		});
	}

	async function confirm() {
		if (!capture) return;
		answerError = confidenceError = null;
		if (answer === null) {
			answerError = m.handwriting_confirm_unreadable();
			return;
		}
		if (confidence === null) {
			confidenceError = m.study_confidence_error();
			confidenceInput?.focus();
			return;
		}
		confirming = true;
		problem = null;
		try {
			const response = await fetch(
				`/courses/${courseId}/study/photo/${capture.captureId}/confirm`,
				{
					method: 'POST',
					headers: { 'content-type': 'application/json', accept: 'application/json' },
					body: JSON.stringify({ confidence, answer, durationMs: Date.now() - startedAt })
				}
			);
			if (response.status === 422) answerError = m.handwriting_confirm_unreadable();
			else if (!response.ok) problem = 'failed';
			else {
				attempt = (await response.json()) as AttemptState;
				watch(attempt);
			}
		} catch {
			problem = 'offline';
		} finally {
			confirming = false;
		}
	}

	function next() {
		void goto(resolve('/courses/[id]/study', { id: courseId }), { invalidateAll: true });
	}

	const locked = $derived(attempt !== null);
	const regions = $derived(capture?.transcription?.regions ?? []);
</script>

<!--
	@component
	The photo of a handwritten answer, from the first picture to the verdict: take the photos,
	wait for the reading, compare the reading with the photo side by side and correct it, confirm,
	and see the verdict that a typed answer would have got. The checker never sees the photo,
	only the text that the person confirmed.
-->
<div class="flow">
	<h2 class="heading">{m.study_task_heading({ position: task.position })}</h2>
	{#if task.promptHtml}
		<RenderedContent html={task.promptHtml} {lang} />
	{/if}

	{#if capture === null || retaking}
		<PhotoCapture {courseId} {sessionId} itemId={task.item.id} onuploaded={uploaded} />
		{#if retaking}
			<div class="actions">
				<Button variant="quiet" onclick={() => (retaking = false)}>{m.handwriting_cancel()}</Button>
			</div>
		{/if}
	{:else if capture.status === 'pending'}
		<div class="status" role="status" aria-live="polite">
			<Icon name="loading" />
			<p class="reading">{m.handwriting_reading()}</p>
		</div>
	{:else if capture.status === 'failed'}
		<ErrorState
			level={2}
			title={m.handwriting_failed_title()}
			text={m.handwriting_failed_text()}
			retryLabel={m.handwriting_failed_retry()}
			onretry={retry}
		/>
		<div class="actions">
			<Button variant="secondary" icon="camera" onclick={() => (retaking = true)}>
				{m.handwriting_retake()}
			</Button>
		</div>
	{:else if capture.transcription}
		<div class="compare">
			<div class="photo">
				<h2 class="title">{m.handwriting_photo_title()}</h2>
				<PhotoPages
					{courseId}
					captureId={capture.captureId}
					pages={capture.pages}
					{regions}
					{active}
				/>
			</div>
			<div class="reading-side">
				<h2 class="title">{m.handwriting_reading_title()}</h2>
				<Uncertain
					{regions}
					legible={capture.transcription.legible}
					{active}
					onshow={(path: string | null) => {
						active = path;
					}}
				/>
				{#key capture.captureId}
					<ConfirmInput
						{task}
						transcription={capture.transcription}
						disabled={locked}
						error={answerError}
						onchange={(value) => {
							answer = value;
						}}
					/>
				{/key}
			</div>
		</div>

		{#if !locked}
			<ConfidenceInput
				bind:this={confidenceInput}
				bind:value={confidence}
				error={confidenceError}
				disabled={confirming}
			/>
			{#if problem === 'failed'}
				<Alert tone="error">{m.study_submit_failed()}</Alert>
			{:else if problem === 'offline'}
				<Alert tone="warning">{m.study_offline()}</Alert>
			{/if}
			<div class="actions">
				<Button
					variant="secondary"
					icon="camera"
					disabled={confirming}
					onclick={() => (retaking = true)}
				>
					{m.handwriting_retake()}
				</Button>
				<Button icon="check" loading={confirming} onclick={confirm}>
					{m.handwriting_confirm()}
				</Button>
			</div>
		{:else if attempt?.status === 'pending'}
			<div class="status" role="status" aria-live="polite">
				<Icon name="loading" />
				<p class="reading">{m.study_checking_cas()}</p>
			</div>
		{:else if attempt?.status === 'resolved'}
			<VerdictPanel verdict={attempt.verdict} {lang} {last} onnext={next} />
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
		margin: 0;
		font-size: 1.25rem;
	}

	.title {
		margin: 0 0 0.5rem;
		font-size: 1rem;
	}

	.compare {
		display: grid;
		grid-template-columns: 1fr;
		gap: 1.5rem;
		align-items: start;
	}

	@media (min-width: 52rem) {
		.compare {
			grid-template-columns: 1fr 1fr;
		}
	}

	.reading-side {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.status {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}

	.reading {
		margin: 0;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 0.75rem;
	}
</style>
