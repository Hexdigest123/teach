<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { HintRung } from '#lib/study/hints.ts';
	import type { HintState } from '#lib/study/types.ts';
	import Button from '../Button.svelte';
	import Icon from '../Icon.svelte';
	import RenderedContent from '../RenderedContent.svelte';

	interface Props {
		hints: HintState;
		/** The next rung is being taken. */
		busy?: boolean;
		/** Something went wrong when the last rung was taken. */
		failed?: boolean;
		lang?: string;
		ontake: () => void;
	}

	let { hints, busy = false, failed = false, lang, ontake }: Props = $props();

	const label = (rung: HintRung): string =>
		rung === 1
			? m.practice_rung_1_label()
			: rung === 2
				? m.practice_rung_2_label()
				: rung === 3
					? m.practice_rung_3_label()
					: m.practice_rung_4_label();
	const cost = (rung: HintRung): string =>
		rung === 1
			? m.practice_rung_1_cost()
			: rung === 2
				? m.practice_rung_2_cost()
				: rung === 3
					? m.practice_rung_3_cost()
					: m.practice_rung_4_cost();
</script>

<!--
	@component
	The hint ladder: the rungs used so far with what they gave, and the next rung with its cost
	in plain words. Climbing is one step at a time and cannot be taken back.
-->
<section class="ladder" aria-label={m.practice_help_heading()}>
	{#if hints.given.length > 0}
		<ol class="used">
			{#each hints.given as hint (hint.rung)}
				<li class="rung">
					<p class="title">
						<Icon name="hint" size="sm" />
						<span>{m.practice_hint_used({ rung: hint.rung, label: label(hint.rung) })}</span>
					</p>
					{#if hint.html}<RenderedContent html={hint.html} {lang} />{/if}
				</li>
			{/each}
		</ol>
	{/if}

	{#if hints.next !== null}
		<div class="next">
			<Button variant="secondary" icon="hint" onclick={ontake} loading={busy}>
				{m.practice_hint_next({ label: label(hints.next) })}
			</Button>
			<p class="cost">{cost(hints.next)}</p>
		</div>
	{:else}
		<p class="cost">{m.practice_hint_none()}</p>
	{/if}
	{#if failed}<p class="failed" role="alert">{m.practice_hint_failed()}</p>{/if}
</section>

<style>
	.ladder {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.used {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.rung {
		padding: 0.75rem 1rem;
		border: 2px solid var(--practice-deep);
		border-radius: var(--radius-control);
		background-color: var(--surface-raised);
	}

	.title {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0 0 0.25rem;
		font-weight: 700;
		color: var(--practice-text);
	}

	.next {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 1rem;
	}

	.cost {
		margin: 0;
		font-size: 0.875rem;
		color: var(--ink-muted);
	}

	.failed {
		margin: 0;
		color: var(--incorrect-text);
		font-weight: 500;
	}
</style>
