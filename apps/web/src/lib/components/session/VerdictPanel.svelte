<script lang="ts">
	import { tick } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { StepStatus, VerdictView } from '#lib/study/types.ts';
	import Button from '../Button.svelte';
	import Icon from '../Icon.svelte';
	import RenderedContent from '../RenderedContent.svelte';
	import FlagControl from '../flag/FlagControl.svelte';
	import Citations from './Citations.svelte';
	import OutcomeStrip from './OutcomeStrip.svelte';
	import ReferenceSolution from './ReferenceSolution.svelte';
	import VerdictIcon from './VerdictIcon.svelte';

	interface Props {
		verdict: VerdictView;
		/** The language of the course, for the reference solution and the explanation. */
		lang?: string;
		/** The last task: the action finishes the session. */
		last?: boolean;
		busy?: boolean;
		/** The course, to open the passages an explanation cites and to report a problem with the task or the verdict. Without it neither is offered. */
		courseId?: string;
		/** Practice: the verdict says what practice does with the task, not what a check does. */
		practice?: boolean;
		onnext: () => void;
	}

	let {
		verdict,
		lang,
		last = false,
		busy = false,
		courseId,
		practice = false,
		onnext
	}: Props = $props();

	const uid = $props.id();
	const headingId = `${uid}-verdict`;

	/** On a phone the panel is a sheet from the bottom edge; Escape lowers it to a bar. */
	let sheet = $state(false);
	let open = $state(true);
	const reopenId = `${uid}-reopen`;

	$effect(() => {
		const query = window.matchMedia('(max-width: 39.99rem)');
		sheet = query.matches;
		const change = (event: MediaQueryListEvent) => (sheet = event.matches);
		query.addEventListener('change', change);
		return () => query.removeEventListener('change', change);
	});

	// The verdict took the place of the answer: the focus goes to it, and a screen reader hears it.
	$effect(() => {
		void verdict.attemptId;
		void tick().then(() => document.getElementById(headingId)?.focus());
	});

	function keydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && sheet && open) {
			event.stopPropagation();
			open = false;
			void tick().then(() => document.getElementById(reopenId)?.focus());
		}
	}

	async function show() {
		open = true;
		await tick();
		document.getElementById(headingId)?.focus();
	}

	const outcomeWord = $derived(
		verdict.skipped
			? m.study_outcome_skipped()
			: verdict.outcome === 'correct'
				? m.study_outcome_correct()
				: verdict.outcome === 'incorrect'
					? m.study_outcome_incorrect()
					: verdict.outcome === 'partial'
						? m.study_outcome_partial()
						: m.study_outcome_inconclusive()
	);

	const sourceWord = $derived(
		verdict.source === 'cas'
			? m.study_source_cas()
			: verdict.source === 'key'
				? m.study_source_key()
				: verdict.source === 'tests'
					? m.study_source_tests()
					: null
	);

	/** A sentence for what the checker said, when it said more than the outcome. */
	const reasonText = $derived.by(() => {
		if (verdict.skipped) return m.study_reason_skipped();
		switch (verdict.reason) {
			case 'invalid_answer':
				return m.study_reason_invalid_answer();
			case 'undecided':
				return m.study_reason_undecided();
			case 'timeout':
				return verdict.source === 'tests'
					? m.study_reason_code_timeout()
					: m.study_reason_timeout();
			case 'busy':
				return m.study_reason_busy();
			case 'internal_error':
				return m.study_reason_internal_error();
			case 'resource_limit':
				return m.study_reason_resource_limit();
			case 'form':
				return m.study_reason_form();
			case 'load_error':
				return m.study_reason_load_error();
			case 'crashed':
				return m.study_reason_crashed();
			case 'count':
				return m.study_reason_count();
			default:
				return null;
		}
	});

	/** What really happens to the skill: from the state the verdict left, or relearning. */
	const nextText = $derived.by(() => {
		if (practice) return m.practice_verdict_no_count();
		if (verdict.outcome === 'inconclusive') return m.study_next_inconclusive();
		const next = verdict.next;
		if (next?.kind === 'relearn' || next?.kind === 'relearn_if_wrong')
			return m.study_next_relearn();
		if (next?.kind === 'returns') {
			if (next.days === 0) return m.study_next_today();
			return next.days === 1
				? m.study_next_days_one()
				: m.study_next_days_other({ days: next.days });
		}
		return m.study_next_correct();
	});

	const stepWord = (status: StepStatus): string =>
		status === 'verified'
			? m.study_lean_step_verified()
			: status === 'false'
				? m.study_lean_step_false()
				: status === 'proved_unjustified'
					? m.study_lean_step_unjustified()
					: status === 'gap'
						? m.study_lean_step_gap()
						: m.study_lean_step_not_checkable();

	const cases = $derived(
		verdict.cases && verdict.cases.length > 0
			? m.study_cases({
					passed: verdict.cases.filter(Boolean).length,
					total: verdict.cases.length
				})
			: null
	);
</script>

<!--
	@component
	The verdict of an answer: below the answer on a wide screen, a sheet rising from the bottom
	edge on a phone. The top strip has the colour, the icon and the word of the outcome; then the
	source, the answer annotated, the explanation slot, the reference solution, what happens next
	and the way on.
-->
{#if sheet && !open}
	<div class="bar" data-outcome={verdict.outcome}>
		<span class="bar-outcome">
			<VerdictIcon name={verdict.outcome} size={22} />
			<span>{m.study_verdict_heading()}</span>
		</span>
		<Button id={reopenId} variant="secondary" onclick={show}>{m.study_show_verdict()}</Button>
		<Button onclick={onnext} loading={busy}>{last ? m.study_finish() : m.study_next_task()}</Button>
	</div>
{:else}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<section
		class="panel"
		class:sheet
		aria-labelledby={headingId}
		onkeydown={keydown}
		data-outcome={verdict.outcome}
		data-source={verdict.source}
	>
		<OutcomeStrip outcome={verdict.outcome} skipped={verdict.skipped} id={headingId} />
		<div class="body">
			<p class="live" role="status" aria-live="polite" class:sr-only={true}>
				{m.study_announce({ outcome: outcomeWord, source: sourceWord ?? '' })}
			</p>
			{#if sourceWord}
				<p class="source" data-source={verdict.source}>
					<VerdictIcon name={verdict.source ?? 'cas'} size={18} />
					<span>{m.study_source_label({ source: sourceWord })}</span>
				</p>
			{/if}
			{#if reasonText}<p class="reason">{reasonText}</p>{/if}
			{#if cases}<p class="reason">{cases}</p>{/if}

			{#if verdict.display && verdict.display.length > 0}
				<section class="answer" aria-label={m.study_your_answer()}>
					<h3 class="label">{m.study_your_answer()}</h3>
					<ol class="lines">
						{#each verdict.display as line, index (index)}
							{@const wrong = verdict.firstErrorStep === index + 1}
							<li class="line" class:wrong>
								{#if wrong}
									<span class="marker">
										<VerdictIcon name="incorrect" size={16} />
										<span>{m.study_wrong_line({ line: index + 1 })}</span>
										{#if verdict.firstErrorStepBy === 'ai'}
											<span class="ai">{m.study_found_by_ai()}</span>
										{/if}
									</span>
								{/if}
								{#if line.kind === 'math'}
									<RenderedContent html={line.html} />
									{#if line.note}<span class="note">{line.note}</span>{/if}
								{:else if line.kind === 'code'}
									<pre class="code">{line.text}</pre>
								{:else}
									<span>{line.text}</span>
								{/if}
							</li>
						{/each}
					</ol>
				</section>
			{/if}

			{#if verdict.steps && verdict.steps.length > 0}
				<section class="answer" aria-label={m.study_lean_steps()}>
					<h3 class="label">{m.study_lean_steps()}</h3>
					<ol class="lines">
						{#each verdict.steps as step (step.index)}
							{@const sound = step.status === 'verified'}
							<li class="line" class:wrong={step.status === 'false'}>
								<span class="marker">
									<VerdictIcon name={sound ? 'correct' : 'incorrect'} size={16} />
									<span>{m.study_lean_step({ line: step.index })}: {stepWord(step.status)}</span>
								</span>
								<span>{step.quote}</span>
							</li>
						{/each}
					</ol>
				</section>
			{/if}

			{#if verdict.explanation?.state === 'pending'}
				<section class="explanation" aria-label={m.study_explanation()}>
					<h3 class="label">
						{m.study_explanation()}
						<span class="ai">{m.study_explanation_ai()}</span>
					</h3>
					<p class="pending">
						<Icon name="loading" size="sm" />
						{m.study_explanation_pending()}
					</p>
				</section>
			{:else if verdict.explanation?.state === 'ready'}
				<section class="explanation" aria-label={m.study_explanation()}>
					<h3 class="label">
						{m.study_explanation()}
						<span class="ai">{m.study_explanation_ai()}</span>
					</h3>
					{#if verdict.explanation.misconception}
						<p class="misconception">
							<span class="label">{m.study_misconception()}</span>
							<span>{verdict.explanation.misconception}</span>
							<span class="ai">{m.study_found_by_ai()}</span>
						</p>
					{/if}
					<RenderedContent html={verdict.explanation.html} {lang} />
					{#if courseId}
						<Citations {courseId} citations={verdict.explanation.citations} {lang} />
					{/if}
				</section>
			{/if}

			{#if verdict.referenceHtml}<ReferenceSolution html={verdict.referenceHtml} {lang} />{/if}

			<section aria-label={m.study_next_heading()}>
				<h3 class="label">{m.study_next_heading()}</h3>
				<p>{nextText}</p>
			</section>

			{#if courseId}<FlagControl {courseId} attemptId={verdict.attemptId} />{/if}

			<div class="actions">
				<Button onclick={onnext} loading={busy} fullWidth>
					{last ? m.study_finish() : m.study_next_task()}
				</Button>
			</div>
		</div>
	</section>
{/if}

<style>
	.panel {
		overflow: hidden;
		border: 2px solid var(--line-strong);
		border-radius: var(--radius-card);
		background-color: var(--surface-raised);
		color: var(--ink);
	}

	.body {
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
		padding: 1.25rem;
	}

	.sheet {
		position: fixed;
		inset: auto 0 0 0;
		z-index: 20;
		max-height: 85dvh;
		overflow-y: auto;
		border-width: 2px 0 0;
		border-radius: var(--radius-sheet) var(--radius-sheet) 0 0;
		box-shadow: 0 -8px 32px rgb(0 0 0 / 0.25);
		animation: rise var(--motion-duration-panel, 250ms) ease-out;
	}

	@media (prefers-reduced-motion: reduce) {
		.sheet {
			animation: none;
		}
	}

	@keyframes rise {
		from {
			transform: translateY(2rem);
			opacity: 0;
		}
	}

	.source {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		align-self: flex-start;
		padding: 0.25rem 0.75rem;
		border: 2px solid var(--line-strong);
		border-radius: 0.75rem;
		font-weight: 500;
	}

	.reason {
		font-weight: 500;
	}

	.label {
		margin-bottom: 0.5rem;
		font-size: 0.875rem;
		font-weight: 700;
		color: var(--ink-muted);
	}

	.lines {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		list-style: none;
		padding: 0;
		margin: 0;
	}

	.line {
		padding: 0.5rem 0.75rem;
		border: 2px solid var(--line);
		border-radius: var(--radius-control);
		overflow-x: auto;
	}

	.line.wrong {
		border-color: var(--incorrect-deep);
		background-color: var(--incorrect-tint);
	}

	.marker {
		display: flex;
		align-items: center;
		gap: 0.375rem;
		font-weight: 700;
		color: var(--incorrect-text);
	}

	.note {
		display: block;
		color: var(--ink-muted);
		font-size: 0.875rem;
	}

	.code {
		margin: 0;
		font-family: var(--font-mono, ui-monospace, monospace);
		font-size: 0.875rem;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	/* AI text looks like AI text: a dashed frame and its own label, nothing of a verdict's colours. */
	.explanation {
		padding: 0.75rem 1rem;
		border: 2px dashed var(--line-strong);
		border-radius: var(--radius-control);
	}

	.misconception {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.25rem 0.5rem;
	}

	.misconception .ai {
		margin-inline-start: 0;
	}

	.ai {
		margin-inline-start: 0.5rem;
		padding: 0.125rem 0.5rem;
		border: 2px solid var(--line-strong);
		border-radius: 9999px;
		color: var(--ink);
		font-size: 0.75rem;
	}

	.pending {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		color: var(--ink-muted);
	}

	.bar {
		position: fixed;
		inset: auto 0 0 0;
		z-index: 20;
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.75rem 1rem;
		border-top: 2px solid var(--line-strong);
		background-color: var(--surface-raised);
		box-shadow: 0 -4px 16px rgb(0 0 0 / 0.2);
	}

	.bar-outcome {
		display: flex;
		align-items: center;
		gap: 0.375rem;
		flex: 1;
		font-weight: 700;
	}
</style>
