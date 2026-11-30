<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import VerdictIcon from './VerdictIcon.svelte';

	interface Props {
		outcome: 'correct' | 'incorrect' | 'partial' | 'inconclusive';
		/** A skipped task is incorrect and says so in its own word. */
		skipped?: boolean;
		/** The heading that the verdict panel is labelled by. */
		id?: string;
		class?: string;
	}

	let { outcome, skipped = false, id, class: className }: Props = $props();

	const words = {
		correct: () => m.study_outcome_correct(),
		incorrect: () => m.study_outcome_incorrect(),
		partial: () => m.study_outcome_partial(),
		inconclusive: () => m.study_outcome_inconclusive()
	};
	// Partly correct is neither a pass nor a fail, and takes the amber of what is not decided.
	const tone = $derived(outcome === 'partial' ? 'inconclusive' : outcome);
</script>

<!--
	@component
	The top strip of the verdict: the colour of the outcome with its icon and its word, because
	colour alone never carries a verdict.
-->
<div
	class="strip {className ?? ''}"
	data-outcome={outcome}
	style:--tone="var(--{tone})"
	style:--tone-ink="var(--{tone}-ink)"
>
	<VerdictIcon name={outcome} size={28} />
	<h2 {id} tabindex="-1" class="word">{skipped ? m.study_outcome_skipped() : words[outcome]()}</h2>
</div>

<style>
	.strip {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		min-height: 3.5rem;
		padding: 0.75rem 1.25rem;
		background-color: var(--tone);
		color: var(--tone-ink);
		border-bottom: 2px solid var(--tone-ink);
	}

	.word {
		font-size: 1.375rem;
		font-weight: 800;
		line-height: 1.2;
	}

	.word:focus-visible {
		outline: 3px solid var(--tone-ink);
		outline-offset: 4px;
		border-radius: 0.5rem;
	}
</style>
