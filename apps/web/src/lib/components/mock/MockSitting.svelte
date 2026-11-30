<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { onMount } from 'svelte';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { m } from '#lib/paraglide/messages.js';
	import type { MockExamPage } from '#lib/mock/types.ts';
	import Alert from '../Alert.svelte';
	import Button from '../Button.svelte';
	import Card from '../Card.svelte';
	import Chip from '../Chip.svelte';
	import Dialog from '../Dialog.svelte';
	import Icon from '../Icon.svelte';
	import RenderedContent from '../RenderedContent.svelte';
	import AnswerArea from '../session/AnswerArea.svelte';

	type Sitting = Extract<MockExamPage, { state: 'sitting' }>;

	interface Props {
		data: Sitting;
	}

	let { data }: Props = $props();

	// The browser's clock may be wrong; the server's end time is measured against the server's now.
	// svelte-ignore state_referenced_locally
	const offset = data.serverNow - Date.now();
	let now = $state(Date.now() + offset);
	const remaining = $derived(Math.max(0, data.deadlineAt - now));

	/** The value of each answer input, null for none. */
	// svelte-ignore state_referenced_locally
	let answers = $state<Record<string, unknown>>(
		Object.fromEntries(data.parts.map((part) => [part.id, part.saved ?? null]))
	);
	let saving = $state<'saved' | 'saving' | 'failed'>('saved');
	let offline = $state(false);
	let confirming = $state(false);
	let ended = false;
	const dirty = new SvelteSet<string>();
	const timers = new SvelteMap<string, ReturnType<typeof setTimeout>>();

	const answered = (id: string) => answers[id] !== null && answers[id] !== undefined;
	const unanswered = $derived(data.parts.filter((part) => !answered(part.id)).length);

	function clock(ms: number): string {
		const total = Math.ceil(ms / 1000);
		const hours = Math.floor(total / 3600);
		const minutes = Math.floor((total % 3600) / 60);
		const seconds = total % 60;
		const two = (value: number) => String(value).padStart(2, '0');
		return hours > 0
			? `${hours}:${two(minutes)}:${two(seconds)}`
			: `${two(minutes)}:${two(seconds)}`;
	}

	/** Said to assistive technology at a few moments only; the clock itself is not read every second. */
	const announcement = $derived.by(() => {
		if (remaining === 0) return m.mock_time_up();
		if (remaining <= 60_000) return m.mock_time_last();
		const minutes = Math.ceil(remaining / 60_000);
		return [30, 10, 5].includes(minutes) && remaining % 60_000 > 55_000
			? m.mock_time_low({ minutes })
			: '';
	});

	async function send(partId: string, keepalive = false): Promise<void> {
		try {
			const response = await fetch(`/courses/${data.course.id}/mock/${data.exam.id}/answer`, {
				method: 'PUT',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify({ partId, answer: answers[partId] ?? null }),
				keepalive
			});
			if (response.status === 409) {
				// The server ended the sitting: it grades what was saved.
				ended = true;
				await invalidateAll();
				return;
			}
			if (!response.ok) throw new Error('not saved');
			dirty.delete(partId);
			offline = false;
		} catch {
			saving = 'failed';
			offline = typeof navigator !== 'undefined' && !navigator.onLine;
			return;
		}
		saving = dirty.size === 0 ? 'saved' : 'saving';
	}

	/** An ordering reports the order it was shown in when it appears: that is no answer yet. */
	function untouchedOrder(part: Sitting['parts'][number], value: unknown): boolean {
		const layout = part.task.item.layout;
		if (layout.kind !== 'ordering' || answered(part.id) || !Array.isArray(value)) return false;
		const shown: unknown[] = layout.pieces.map((piece) => piece.id);
		return value.length === shown.length && value.every((id, index) => id === shown[index]);
	}

	function change(part: Sitting['parts'][number], value: unknown) {
		if (untouchedOrder(part, value)) return;
		const partId = part.id;
		answers[partId] = value;
		dirty.add(partId);
		saving = 'saving';
		clearTimeout(timers.get(partId));
		timers.set(
			partId,
			setTimeout(() => void send(partId), 700)
		);
	}

	/** Sends every answer that is not saved yet, now. */
	async function flush(keepalive = false): Promise<void> {
		for (const timer of timers.values()) clearTimeout(timer);
		timers.clear();
		await Promise.all([...dirty].map((id) => send(id, keepalive)));
	}

	onMount(() => {
		const tick = setInterval(() => {
			now = Date.now() + offset;
			if (!ended && now >= data.deadlineAt) {
				ended = true;
				// The server decides: the next load grades the sitting at its end time.
				void flush().then(() => invalidateAll());
			}
		}, 1000);
		const retry = setInterval(() => {
			if (saving === 'failed') for (const id of [...dirty]) void send(id);
		}, 10_000);
		const hide = () => {
			if (document.visibilityState === 'hidden') void flush(true);
		};
		const online = () => {
			offline = false;
			void flush();
		};
		document.addEventListener('visibilitychange', hide);
		window.addEventListener('online', online);
		return () => {
			clearInterval(tick);
			clearInterval(retry);
			document.removeEventListener('visibilitychange', hide);
			window.removeEventListener('online', online);
			for (const timer of timers.values()) clearTimeout(timer);
		};
	});
</script>

<!--
	@component
	The exam while it is sat: all tasks on one page, a navigator, the clock and the saved state. The
	screen has the check colour and nothing of the game layer. Answers are saved a moment after
	each change and again when the page is hidden; the end is the one the server set.
-->
<div class="screen">
	<header class="band">
		<div class="inner">
			<p class="mode">
				<Icon name="shield" size="sm" />
				<span class="name">{m.mock_mode()}</span>
				<span class="note">{m.mock_mode_note()}</span>
			</p>
			<p class="title">{data.exam.title}</p>
			<p class="clock" role="timer" aria-label={m.mock_clock_label()}>
				<Icon name="clock" size="sm" />
				<span class="time">{clock(remaining)}</span>
			</p>
			<div class="submit">
				<Button onclick={() => (confirming = true)} icon="check">{m.mock_submit()}</Button>
			</div>
			<nav class="navigator" aria-label={m.mock_nav_label()}>
				<ol>
					{#each data.parts as part (part.id)}
						<li>
							<a
								href="#part-{part.ordinal}"
								class="step"
								data-answered={answered(part.id)}
								aria-label={answered(part.id)
									? m.mock_nav_answered({ n: part.ordinal })
									: m.mock_nav_open({ n: part.ordinal })}
							>
								{part.ordinal}
							</a>
						</li>
					{/each}
				</ol>
			</nav>
		</div>
	</header>

	<div class="sr-only" role="status" aria-live="polite">{announcement}</div>

	<main id="main" tabindex="-1" class="content">
		{#if saving === 'failed'}
			<Alert tone={offline ? 'warning' : 'error'}>
				{offline ? m.mock_save_offline() : m.mock_save_failed()}
			</Alert>
		{/if}

		{#each data.parts as part (part.id)}
			<Card as="section" id="part-{part.ordinal}" aria-labelledby="task-{part.ordinal}">
				<div class="task">
					<div class="head">
						<h2 id="task-{part.ordinal}" class="heading">
							{m.mock_task_heading({ n: part.ordinal })}
						</h2>
						<Chip>{m.mock_points({ points: part.points })}</Chip>
					</div>
					{#if part.task.promptHtml}
						<RenderedContent html={part.task.promptHtml} lang={data.course.locale} />
					{/if}
					<AnswerArea
						task={part.task}
						initial={part.saved}
						onchange={(value) => change(part, value)}
					/>
				</div>
			</Card>
		{/each}

		<p class="saved" role="status" aria-live="polite">
			{#if saving === 'saved'}
				<Icon name="check" size="sm" />
				{m.mock_save_saved()}
			{:else if saving === 'saving'}
				<Icon name="loading" size="sm" />
				{m.mock_save_saving()}
			{/if}
		</p>
	</main>

	<Dialog
		bind:open={confirming}
		title={m.mock_submit_title()}
		description={unanswered > 0
			? m.mock_submit_text({ count: unanswered })
			: m.mock_submit_text_all()}
		confirmLabel={m.mock_submit_confirm()}
		cancelLabel={m.mock_submit_stay()}
		confirmForm="mock-submit"
		size="regular"
	>
		<form
			id="mock-submit"
			method="POST"
			action="?/submit"
			use:enhance={async () => {
				ended = true;
				await flush();
				return async ({ update }) => {
					await update();
				};
			}}
		></form>
	</Dialog>
</div>

<style>
	.screen {
		min-height: 100dvh;
		background-color: var(--check-tint);
		color: var(--ink);
	}

	.band {
		position: sticky;
		top: 0;
		z-index: 10;
		background-color: var(--check);
		color: var(--check-ink);
		border-bottom: 2px solid var(--check-deep);
	}

	.inner {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto auto;
		grid-template-areas:
			'mode clock submit'
			'title title title'
			'nav nav nav';
		align-items: center;
		gap: 0.5rem 1rem;
		max-width: 48rem;
		margin-inline: auto;
		padding: 0.75rem 1rem;
	}

	.mode {
		grid-area: mode;
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-width: 0;
		font-weight: 500;
	}

	.name {
		font-weight: 800;
	}

	.title {
		grid-area: title;
		font-weight: 700;
		overflow-wrap: anywhere;
	}

	.clock {
		grid-area: clock;
		display: flex;
		align-items: center;
		gap: 0.375rem;
		font-weight: 900;
	}

	.time {
		font-variant-numeric: tabular-nums;
	}

	.submit {
		grid-area: submit;
	}

	.navigator {
		grid-area: nav;
	}

	.navigator ol {
		display: flex;
		flex-wrap: wrap;
		gap: 0.375rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.step {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 2.25rem;
		min-height: 2.25rem;
		border: 2px solid var(--check-deep);
		border-radius: var(--radius-control);
		color: var(--check-ink);
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		text-decoration: none;
	}

	/* Answered tasks are filled, open ones are outlined: a shape that does not rely on colour. */
	.step[data-answered='true'] {
		background-color: var(--check-ink);
		color: var(--check);
	}

	.step:focus-visible {
		outline: 3px solid var(--check-ink);
		outline-offset: 2px;
	}

	.content {
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
		max-width: 48rem;
		margin-inline: auto;
		padding: 2rem 1rem 8rem;
	}

	.content:focus {
		outline: none;
	}

	.content :global(section) {
		scroll-margin-top: 10rem;
	}

	.task {
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
	}

	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
	}

	.heading {
		font-size: 0.875rem;
		font-weight: 700;
		color: var(--ink-muted);
	}

	.saved {
		display: flex;
		align-items: center;
		gap: 0.375rem;
		min-height: 1.5rem;
		color: var(--ink-muted);
		font-size: 0.875rem;
	}
</style>
