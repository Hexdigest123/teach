<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { RubricLine } from '#lib/proofs/types.ts';
	import Button from '../Button.svelte';
	import Checkbox from '../Checkbox.svelte';

	interface Props {
		criteria: RubricLine[];
		busy?: boolean;
		onsubmit: (ticked: string[]) => void;
	}

	let { criteria, busy = false, onsubmit }: Props = $props();

	// A bound checkbox has a value from the start; the criteria are fixed for the life of the form.
	// svelte-ignore state_referenced_locally
	let ticked = $state<Record<string, boolean>>(
		Object.fromEntries(criteria.map((criterion) => [criterion.id, false]))
	);

	function submit(event: SubmitEvent) {
		event.preventDefault();
		onsubmit(criteria.filter((criterion) => ticked[criterion.id]).map((criterion) => criterion.id));
	}
</script>

<!--
	@component
	The self-assessment: after the reference proof is shown, the person ticks the criteria of the
	rubric that their own proof meets. It is recorded before the AI assessment is shown.
-->
<form class="self" onsubmit={submit}>
	<fieldset>
		<legend>{m.proofs_self_legend()}</legend>
		<ul>
			{#each criteria as criterion (criterion.id)}
				<li>
					<Checkbox
						bind:checked={ticked[criterion.id]}
						label={criterion.text}
						hint={m.proofs_points({ points: criterion.points })}
						disabled={busy}
					/>
				</li>
			{/each}
		</ul>
	</fieldset>
	<div class="actions">
		<Button type="submit" loading={busy} icon="check">{m.proofs_self_submit()}</Button>
	</div>
</form>

<style>
	.self {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	fieldset {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		min-width: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}

	legend {
		margin-bottom: 0.5rem;
		font-weight: 700;
	}

	ul {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.actions {
		display: flex;
		justify-content: flex-end;
	}
</style>
