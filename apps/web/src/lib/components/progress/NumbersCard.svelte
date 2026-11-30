<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import Card from '../Card.svelte';
	import Chip from '../Chip.svelte';
	import Icon from '../Icon.svelte';
	import { isLittleEvidence, percentOf, readCalibration } from './format.ts';

	interface Props {
		kind: 'delayed' | 'variants' | 'calibration';
		/** The number and the count of checks it rests on; no value when there is nothing to measure. */
		value: { value: number | null; n: number };
		headingLevel?: 2 | 3 | 4;
	}

	let { kind, value, headingLevel = 3 }: Props = $props();

	const NBSP = String.fromCharCode(0xa0);

	const title = $derived(
		kind === 'delayed'
			? m.progress_delayed_title()
			: kind === 'variants'
				? m.progress_variants_title()
				: m.progress_calibration_title()
	);

	/** The big figure and the one plain sentence, both from the same cut number. */
	const reading = $derived.by(() => {
		if (value.value === null) return { figure: '–', sentence: m.progress_number_none() };
		if (kind === 'calibration') {
			const { reading: how, points } = readCalibration(value.value);
			if (how === 'matching')
				return { figure: `±${points}`, sentence: m.progress_calibration_matching() };
			return how === 'over'
				? { figure: `+${points}`, sentence: m.progress_calibration_over({ points }) }
				: { figure: `−${points}`, sentence: m.progress_calibration_under({ points }) };
		}
		const percent = percentOf(value.value);
		return {
			figure: `${percent}${NBSP}%`,
			sentence:
				kind === 'delayed'
					? m.progress_delayed_text({ percent })
					: m.progress_variants_text({ percent })
		};
	});
</script>

<!--
	@component
	One of the three numbers of progress (03, "What the learner sees as progress"): an icon, the
	figure, one plain sentence that says what it means with the number in it, and the count of
	checks it rests on. The figure is cut and never rounded up; a number on fewer than five
	checks says so. Practice never enters it.
-->
<Card as="article" class="numbers-card">
	<div class="head">
		<span class="icon"><Icon name={kind === 'variants' ? 'variants' : kind} size="lg" /></span>
		<svelte:element this={`h${headingLevel}`} class="title">{title}</svelte:element>
	</div>
	<p class="figure" data-kind={kind}>{reading.figure}</p>
	<p class="sentence">{reading.sentence}</p>
	{#if value.n > 0}
		<p class="basis">
			{value.n === 1 ? m.progress_number_basis_one() : m.progress_number_basis({ count: value.n })}
			{#if isLittleEvidence(value.n)}
				<Chip icon="info">{m.progress_little_evidence()}</Chip>
			{/if}
		</p>
	{/if}
</Card>

<style>
	:global(.numbers-card) {
		display: grid;
		gap: 0.5rem;
		align-content: start;
	}

	.head {
		display: flex;
		align-items: center;
		gap: 0.625rem;
	}

	.icon {
		display: flex;
		color: var(--accent-text);
	}

	.title {
		font-size: 1.0625rem;
		font-weight: 700;
		line-height: 1.3;
	}

	.figure {
		font-size: var(--text-display);
		font-weight: var(--text-display--font-weight);
		line-height: var(--text-display--line-height);
		font-variant-numeric: tabular-nums;
	}

	.sentence {
		color: var(--ink);
	}

	.basis {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}
</style>
