<script lang="ts">
	import type { IntroWorkedStep } from '#lib/diagnose/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import Button from '../Button.svelte';
	import Chip from '../Chip.svelte';
	import RenderedContent from '../RenderedContent.svelte';

	interface Props {
		steps: IntroWorkedStep[];
		/** Self-explanation: the principles to choose from, for every step not yet explained. */
		principles?: string[] | null;
		/** Last steps that are hidden: the learner gives the result. */
		hidden?: number;
		lang?: string;
		/** The choice being sent, as `step:principle`. */
		busy?: string | null;
		onexplain?: (step: number, principle: string) => void;
	}

	let { steps, principles = null, hidden = 0, lang, busy = null, onexplain }: Props = $props();
</script>

<!--
	@component
	The steps of a worked example, each with the principle that justifies it. While the principle
	of a step is not yet named, the learner chooses it among the principles of the example; the
	hidden last steps of a faded example are listed as missing.
-->
<ol class="steps">
	{#each steps as step, index (index)}
		<li class="step">
			<RenderedContent html={step.html} {lang} />
			{#if step.principle !== null}
				<div class="principle">
					<Chip
						tone={step.correct === false ? 'danger' : step.correct ? 'mastered' : 'neutral'}
						icon={step.correct === false ? 'close' : step.correct ? 'check' : undefined}
					>
						{step.principle}
					</Chip>
					{#if step.correct === false && step.chosen !== null}
						<span class="chosen">{m.introduce_explain_chosen({ principle: step.chosen })}</span>
					{/if}
				</div>
			{:else if principles !== null}
				<div class="choices" role="group" aria-labelledby={`explain-${index}`}>
					<p id={`explain-${index}`} class="question">{m.introduce_explain_question()}</p>
					<div class="options">
						{#each principles as principle (principle)}
							<Button
								variant="secondary"
								loading={busy === `${index}:${principle}`}
								disabled={busy !== null}
								onclick={() => onexplain?.(index, principle)}
							>
								{principle}
							</Button>
						{/each}
					</div>
				</div>
			{/if}
		</li>
	{/each}
	{#each [...Array(hidden).keys()] as index (index)}
		<li class="step missing">{m.introduce_step_missing()}</li>
	{/each}
</ol>

<style>
	.steps {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		padding-left: 1.5rem;
	}

	.step {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.missing {
		color: var(--ink-muted);
		font-weight: 700;
	}

	.principle {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}

	.chosen {
		font-size: 0.875rem;
		color: var(--ink-muted);
	}

	.question {
		font-size: 0.875rem;
		font-weight: 700;
	}

	.options {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 0.5rem;
	}
</style>
