<script lang="ts">
	import type { ReviewEntry } from '#lib/diagnose/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import Card from '../Card.svelte';
	import RenderedContent from '../RenderedContent.svelte';
	import VerdictIcon from '../session/VerdictIcon.svelte';

	interface Props {
		entries: ReviewEntry[];
		/** The language of the course, for the rendered task text. */
		lang?: string;
	}

	let { entries, lang }: Props = $props();

	const outcomeText = (entry: ReviewEntry): string => {
		if (entry.skipped) return m.study_outcome_skipped();
		switch (entry.outcome) {
			case 'correct':
				return m.study_outcome_correct();
			case 'incorrect':
				return m.study_outcome_incorrect();
			case 'partial':
				return m.study_outcome_partial();
			case 'inconclusive':
				return m.study_outcome_inconclusive();
			default:
				return m.diagnose_review_checking();
		}
	};
</script>

<!--
	@component
	The answered probes of a diagnosis, each with the learner's answer and the reference solution,
	shown once when the diagnosis ends. The solution is open: studying it is the point.
-->
<ol class="entries">
	{#each entries as entry (entry.attemptId)}
		<li>
			<Card as="article" aria-labelledby="review-{entry.attemptId}">
				<h2 id="review-{entry.attemptId}" class="heading">
					{m.diagnose_review_question({ position: entry.position })}
					{#if entry.skill}<span class="skill">{entry.skill}</span>{/if}
				</h2>
				<div class="prompt"><RenderedContent html={entry.promptHtml} {lang} /></div>

				<section class="part" aria-label={m.study_your_answer()}>
					<h3 class="label">{m.study_your_answer()}</h3>
					{#if entry.skipped}
						<p>{m.diagnose_dont_know()}</p>
					{:else if entry.display && entry.display.length > 0}
						<ol class="lines">
							{#each entry.display as line, index (index)}
								<li>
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
					{/if}
					<p class="outcome">
						{#if entry.outcome !== null && !entry.skipped}
							<VerdictIcon name={entry.outcome} size={16} />
						{/if}
						<span>{outcomeText(entry)}</span>
					</p>
				</section>

				<section class="part" aria-label={m.study_reference()}>
					<h3 class="label">{m.study_reference()}</h3>
					{#if entry.referenceHtml}
						<RenderedContent html={entry.referenceHtml} {lang} />
					{:else}
						<p class="muted">{m.diagnose_review_no_solution()}</p>
					{/if}
				</section>
			</Card>
		</li>
	{/each}
</ol>

<style>
	.entries {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		margin-top: 1.5rem;
		padding: 0;
		list-style: none;
	}

	.heading {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.25rem 0.75rem;
		font-size: 1.125rem;
		font-weight: 800;
	}

	.skill {
		color: var(--ink-muted);
		font-size: 0.9375rem;
		font-weight: 600;
	}

	.prompt {
		margin-top: 0.75rem;
	}

	.part {
		margin-top: 1rem;
	}

	.label {
		font-size: 0.875rem;
		font-weight: 700;
		color: var(--ink-muted);
	}

	.lines {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		margin-top: 0.25rem;
		padding: 0;
		list-style: none;
	}

	.note {
		margin-left: 0.5rem;
		color: var(--ink-muted);
	}

	.code {
		overflow-x: auto;
		font-family: var(--font-mono, monospace);
		white-space: pre-wrap;
	}

	.outcome {
		display: flex;
		align-items: center;
		gap: 0.375rem;
		margin-top: 0.5rem;
		font-weight: 600;
	}

	.muted {
		color: var(--ink-muted);
	}
</style>
