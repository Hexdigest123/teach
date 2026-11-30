<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from '../Icon.svelte';
	import { joinIds } from '../field-context.ts';

	interface Props {
		legend: string;
		hint?: string;
		error?: string | null;
		legendHidden?: boolean;
		disabled?: boolean;
		/** The ids of the elements that describe the group besides its hint and error. */
		describedby?: string;
		class?: string;
		children: Snippet;
	}

	let {
		legend,
		hint,
		error,
		legendHidden = false,
		disabled = false,
		describedby,
		class: className,
		children
	}: Props = $props();

	const uid = $props.id();
	const hintId = $derived(`${uid}-hint`);
	const errorId = $derived(`${uid}-error`);
</script>

<!--
	@component
	What the answer inputs made of several controls share: a fieldset with a
	legend that names the whole answer, an optional hint and an error that is
	text and an icon, read out when it appears.
-->
<fieldset
	class={['group', className]}
	{disabled}
	aria-describedby={joinIds(hint && hintId, error && errorId, describedby)}
>
	<legend class={legendHidden ? 'sr-only' : 'legend'}>{legend}</legend>
	{#if hint}
		<p id={hintId} class="hint">{hint}</p>
	{/if}
	{@render children()}
	{#if error}
		<p id={errorId} class="error" role="alert">
			<Icon name="error" size="sm" />
			<span>{error}</span>
		</p>
	{/if}
</fieldset>

<style>
	.group {
		display: grid;
		gap: 0.5rem;
		min-width: 0;
		border: 0;
		margin: 0;
		padding: 0;
	}

	.legend {
		padding: 0;
		font-weight: 500;
	}

	.hint {
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: var(--text-caption--line-height);
	}

	.error {
		display: flex;
		align-items: flex-start;
		gap: 0.375rem;
		color: var(--danger-text);
		font-size: var(--text-caption);
		font-weight: 500;
		line-height: var(--text-caption--line-height);
	}

	.error :global(.ui-icon) {
		margin-block-start: 0.1875rem;
	}
</style>
