<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { ProofState } from '#lib/proofs/types.ts';
	import Alert from '../Alert.svelte';
	import Chip from '../Chip.svelte';
	import OutcomeStrip from '../session/OutcomeStrip.svelte';

	type Resolved = Extract<ProofState, { status: 'resolved' }>;
	interface Props {
		result: Resolved;
		id: string;
	}

	let { result, id }: Props = $props();

	const reasons: Record<string, () => string> = {
		agreed: () => m.proofs_ai_reason_agreed(),
		disagreed: () => m.proofs_ai_reason_disagreed(),
		assessor_failed: () => m.proofs_ai_reason_assessor_failed(),
		too_short: () => m.proofs_ai_reason_too_short()
	};
	const reason = $derived(result.aiReason ? reasons[result.aiReason]?.() : undefined);
	const total = $derived(result.results.reduce((sum, r) => sum + r.points, 0));
</script>

<!--
	@component
	The result of a free-text proof: the outcome and where it comes from, and for each criterion
	what the person ticked and what the assessments awarded, with the passage that earned it.
	A criterion is awarded only with a quote that is in the person's text.
-->
<section class="result" aria-labelledby={id}>
	<OutcomeStrip outcome={result.outcome} {id} />
	<p class="source">
		<Chip tone="neutral">
			{result.source === 'ai+self' ? m.proofs_source_ai_self() : m.proofs_source_none()}
		</Chip>
	</p>
	{#if reason}
		<Alert tone={result.aiReason === 'agreed' ? 'info' : 'warning'}>{reason}</Alert>
	{/if}
	{#if result.outcome === 'inconclusive'}
		<Alert tone="info">{m.study_next_inconclusive()}</Alert>
	{/if}

	<h3 class="heading">{m.proofs_criteria_heading({ total })}</h3>
	<ul class="criteria">
		{#each result.results as criterion (criterion.id)}
			<li class="criterion">
				<div class="line">
					<span class="text">{criterion.text}</span>
					<span class="points">{m.proofs_points({ points: criterion.points })}</span>
				</div>
				<div class="marks">
					<Chip tone="neutral" icon={criterion.self ? 'check' : 'close'}>
						{m.proofs_mark_self({
							state: criterion.self ? m.proofs_met() : m.proofs_not_met()
						})}
					</Chip>
					{#if result.assessments > 0}
						<Chip tone="neutral" icon={criterion.awardedBy > 0 ? 'check' : 'close'}>
							{m.proofs_mark_ai({ count: criterion.awardedBy, total: result.assessments })}
						</Chip>
					{/if}
				</div>
				{#if criterion.quote}
					<blockquote class="quote">
						<span class="label">{m.proofs_quote()}</span>
						<span>{criterion.quote}</span>
					</blockquote>
				{/if}
			</li>
		{/each}
	</ul>
</section>

<style>
	.result {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.source {
		margin: 0;
	}

	.heading {
		font-size: 1rem;
		font-weight: 700;
	}

	.criteria {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.criterion {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding: 0.75rem 1rem;
		border: 2px solid var(--line);
		border-radius: var(--radius-card);
		background-color: var(--surface-raised);
	}

	.line {
		display: flex;
		justify-content: space-between;
		gap: 1rem;
	}

	.points {
		flex-shrink: 0;
		color: var(--ink-muted);
		font-size: 0.875rem;
	}

	.marks {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.quote {
		display: flex;
		flex-direction: column;
		gap: 0.125rem;
		margin: 0;
		padding-inline-start: 0.75rem;
		border-inline-start: 3px solid var(--line);
		overflow-wrap: anywhere;
		white-space: pre-wrap;
	}

	.label {
		color: var(--ink-muted);
		font-size: 0.75rem;
		font-weight: 700;
	}
</style>
