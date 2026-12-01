<script lang="ts">
	import { tick } from 'svelte';
	import type { SafeHtml } from '#lib/safe-html.ts';
	import { m } from '#lib/paraglide/messages.js';
	import {
		failureOfStatus,
		readTutorStream,
		type TutorFailure,
		type TutorStreamEvent
	} from '#lib/study/tutor-stream.ts';
	import Alert from '../Alert.svelte';
	import Button from '../Button.svelte';
	import Field from '../Field.svelte';
	import Icon from '../Icon.svelte';
	import RenderedContent from '../RenderedContent.svelte';
	import Textarea from '../Textarea.svelte';

	interface Props {
		courseId: string;
		sessionId: string;
		itemId: string;
		lang?: string;
		/** After a wrong answer: the line of the answer the verifier found wrong, where the tutor starts. */
		fromStep?: number | null;
	}

	let { courseId, sessionId, itemId, lang, fromStep = null }: Props = $props();

	interface Turn {
		role: 'learner' | 'tutor';
		text: string;
		html: SafeHtml | null;
		/** The tutor message is still arriving. */
		streaming: boolean;
		stopped: boolean;
		interrupted: boolean;
	}

	let turns = $state<Turn[]>([]);
	let draft = $state('');
	let busy = $state(false);
	let failure = $state<TutorFailure | null>(null);
	let log: HTMLElement | undefined = $state();
	let input: HTMLTextAreaElement | null = $state(null);

	const failureText = (kind: TutorFailure): string =>
		kind === 'budget'
			? m.practice_tutor_budget()
			: kind === 'unavailable'
				? m.practice_tutor_unavailable()
				: kind === 'refused'
					? m.practice_tutor_refused()
					: m.practice_tutor_failed();

	async function scroll() {
		await tick();
		log?.scrollTo({ top: log.scrollHeight });
	}

	async function call(kind: 'hint' | 'chat', message: string | null) {
		if (busy) return;
		busy = true;
		failure = null;
		const history = turns
			.filter((turn) => turn.text !== '' && !turn.stopped)
			.slice(-10)
			.map((turn) => ({ role: turn.role, text: turn.text.slice(0, 2000) }));
		if (kind === 'chat' && message !== null) {
			turns.push({
				role: 'learner',
				text: message,
				html: null,
				streaming: false,
				stopped: false,
				interrupted: false
			});
		}
		turns.push({
			role: 'tutor',
			text: '',
			html: null,
			streaming: true,
			stopped: false,
			interrupted: false
		});
		const reply = turns[turns.length - 1];
		void scroll();
		try {
			const response = await fetch(`/courses/${courseId}/study/tutor`, {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' },
				body: JSON.stringify({
					sessionId,
					itemId,
					kind,
					...(kind === 'chat' ? { message, history } : {})
				})
			});
			if (!response.ok || !response.body) {
				failure = failureOfStatus(response.status);
				turns.pop();
				return;
			}
			let ended = false;
			await readTutorStream(response.body, (event: TutorStreamEvent) => {
				if (event.t === 'text') {
					reply.text += event.d;
					void scroll();
				} else if (event.t === 'html') {
					reply.html = event.d;
				} else if (event.t === 'stopped') {
					reply.stopped = true;
					ended = true;
				} else if (event.t === 'error') {
					failure = 'failed';
					ended = true;
				} else {
					ended = true;
				}
			});
			if (!ended) reply.interrupted = true;
			if (reply.text === '' && !reply.stopped) turns.pop();
		} catch {
			failure = 'failed';
			if (reply.text === '') turns.pop();
			else reply.interrupted = true;
		} finally {
			reply.streaming = false;
			busy = false;
			void scroll();
		}
	}

	/** Writes the hint of the rung the learner has reached. Called by the task after taking a rung. */
	export function requestHint(): Promise<void> {
		return call('hint', null);
	}

	async function send(event: SubmitEvent) {
		event.preventDefault();
		const message = draft.trim();
		if (message === '' || busy) return;
		draft = '';
		await call('chat', message);
		input?.focus();
	}

	function keydown(event: KeyboardEvent) {
		// Enter belongs to this box: the task around it must not take it for the answer.
		if (event.key !== 'Enter') return;
		event.stopPropagation();
		if ((event.ctrlKey || event.metaKey) && !event.isComposing) {
			event.preventDefault();
			(event.currentTarget as HTMLElement).closest('form')?.requestSubmit();
		}
	}
</script>

<!--
	@component
	The tutor of practice mode. It looks like AI text and says so: a dashed frame, its own
	label, and no mascot. Its messages stream in; when one has ended, the formulas are set.
-->
<section class="tutor" aria-label={m.practice_tutor_label()}>
	<h3 class="heading">
		<Icon name="tutor" size="sm" />
		<span>{m.practice_tutor_label()}</span>
		<span class="ai">{m.study_explanation_ai()}</span>
	</h3>
	{#if fromStep}<p class="from">{m.practice_tutor_from_step({ line: fromStep })}</p>{/if}

	{#if turns.length > 0}
		<div class="log" bind:this={log} role="log" aria-live="polite" aria-relevant="additions text">
			{#each turns as turn, index (index)}
				<div class="turn" data-role={turn.role}>
					<p class="who">
						{turn.role === 'tutor' ? m.practice_tutor_label() : m.practice_tutor_you()}
					</p>
					{#if turn.role === 'tutor' && turn.html}
						<RenderedContent html={turn.html} {lang} />
					{:else}
						<p class="text">{turn.text}</p>
					{/if}
					{#if turn.streaming && turn.text === ''}
						<p class="thinking"><Icon name="loading" size="sm" />{m.practice_tutor_thinking()}</p>
					{/if}
					{#if turn.stopped}<p class="note">{m.practice_tutor_stopped()}</p>{/if}
					{#if turn.interrupted}<p class="note">{m.practice_tutor_interrupted()}</p>{/if}
				</div>
			{/each}
		</div>
	{/if}

	{#if failure}<Alert tone="warning">{failureText(failure)}</Alert>{/if}

	<form class="ask" onsubmit={send}>
		<Field label={m.practice_tutor_ask()}>
			<Textarea bind:ref={input} bind:value={draft} rows={2} maxlength={2000} onkeydown={keydown} />
		</Field>
		<Button
			type="submit"
			variant="secondary"
			icon="send"
			loading={busy}
			disabled={draft.trim() === ''}
		>
			{m.practice_tutor_send()}
		</Button>
	</form>
</section>

<style>
	/* AI text looks like AI text: a dashed frame and its own label, in the colour of practice. */
	.tutor {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		padding: 1rem;
		border: 2px dashed var(--practice-deep);
		border-radius: var(--radius-card);
		background-color: var(--surface-raised);
	}

	.heading {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0;
		font-size: 0.875rem;
		font-weight: 700;
		color: var(--practice-text);
	}

	.from {
		margin: 0;
		font-weight: 700;
	}

	.ai {
		padding: 0.125rem 0.5rem;
		border: 2px solid var(--line-strong);
		border-radius: 9999px;
		color: var(--ink);
		font-size: 0.75rem;
	}

	.log {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		max-height: 24rem;
		overflow-y: auto;
	}

	.turn[data-role='learner'] {
		align-self: flex-end;
		max-width: 90%;
		padding: 0.5rem 0.75rem;
		border: 2px solid var(--line);
		border-radius: var(--radius-control);
	}

	.who {
		margin: 0 0 0.125rem;
		font-size: 0.75rem;
		font-weight: 700;
		color: var(--ink-muted);
	}

	.text {
		margin: 0;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.thinking {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0;
		color: var(--ink-muted);
	}

	.note {
		margin: 0.25rem 0 0;
		font-size: 0.875rem;
		color: var(--ink-muted);
	}

	.ask {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 0.5rem;
	}

	.ask :global(button) {
		align-self: flex-start;
	}

	.ask :global(.textarea) {
		resize: vertical;
	}
</style>
