<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import Icon from '../Icon.svelte';

	interface Props {
		value?: 1 | 2 | 3 | 4 | null;
		onchange?: (value: 1 | 2 | 3 | 4) => void;
		error?: string | null;
		disabled?: boolean;
	}

	let { value = $bindable(null), onchange, error = null, disabled = false }: Props = $props();

	const uid = $props.id();
	const levels = [1, 2, 3, 4] as const;
	const labels = {
		1: () => m.study_confidence_1(),
		2: () => m.study_confidence_2(),
		3: () => m.study_confidence_3(),
		4: () => m.study_confidence_4()
	};

	let group: HTMLFieldSetElement | undefined = $state();

	function choose(level: 1 | 2 | 3 | 4) {
		if (disabled) return;
		value = level;
		onchange?.(level);
	}

	/** The number keys 1 to 4 choose, wherever the focus is inside the group. */
	function keydown(event: KeyboardEvent) {
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		const level = Number(event.key);
		if (level >= 1 && level <= 4) {
			event.preventDefault();
			choose(level as 1 | 2 | 3 | 4);
			group?.querySelector<HTMLInputElement>(`input[value="${level}"]`)?.focus();
		}
	}

	export function focus() {
		(group?.querySelector('input:checked') ?? group?.querySelector('input'))?.dispatchEvent(
			new FocusEvent('focus')
		);
		group?.querySelector<HTMLInputElement>('input:checked, input')?.focus();
	}
</script>

<!--
	@component
	Four large labelled pills for the stated confidence. A radio group: arrow keys move, and
	the number keys 1 to 4 choose.
-->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<fieldset
	bind:this={group}
	class="group"
	aria-describedby={error ? `${uid}-error` : undefined}
	onkeydown={keydown}
	{disabled}
>
	<legend class="legend">{m.study_confidence_legend()}</legend>
	<div class="pills">
		{#each levels as level (level)}
			<label class="pill" class:chosen={value === level}>
				<input
					type="radio"
					name="{uid}-confidence"
					value={level}
					checked={value === level}
					onchange={() => choose(level)}
					class="sr-only"
				/>
				<span class="number" aria-hidden="true">{level}</span>
				<span>{labels[level]()}</span>
			</label>
		{/each}
	</div>
	{#if error}
		<p id="{uid}-error" class="error">
			<Icon name="warning" size="sm" />
			{error}
		</p>
	{/if}
</fieldset>

<style>
	.group {
		border: 0;
		padding: 0;
		margin: 0;
		min-width: 0;
	}

	.legend {
		margin-bottom: 0.5rem;
		font-weight: 500;
		color: var(--ink);
	}

	.pills {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0.5rem;
	}

	@media (min-width: 40rem) {
		.pills {
			grid-template-columns: repeat(4, minmax(0, 1fr));
		}
	}

	.pill {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
		min-height: 3rem;
		padding: 0.5rem 1rem;
		border: 2px solid var(--line-strong);
		border-radius: 9999px;
		background-color: var(--surface-raised);
		color: var(--ink);
		font-weight: 700;
		cursor: pointer;
		transition:
			background-color var(--motion-duration-press, 100ms),
			border-color var(--motion-duration-press, 100ms);
	}

	.pill:hover {
		background-color: var(--surface-sunken);
	}

	.pill:has(input:focus-visible) {
		outline: 3px solid var(--focus);
		outline-offset: 2px;
	}

	.pill.chosen {
		background-color: var(--check);
		border-color: var(--check-deep);
		color: var(--check-ink);
	}

	.number {
		font-variant-numeric: tabular-nums;
		font-weight: 900;
		opacity: 0.8;
	}

	.error {
		display: flex;
		align-items: center;
		gap: 0.375rem;
		margin-top: 0.5rem;
		color: var(--danger-text);
		font-weight: 500;
	}
</style>
