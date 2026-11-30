<script lang="ts">
	import Icon from './Icon.svelte';
	import { joinIds } from './field-context.ts';
	import type { RadioOption } from './types.ts';

	interface Props {
		/** What is being chosen. It is the name of the group for assistive technology. */
		legend: string;
		/** The name under which the value is submitted with a form. */
		name: string;
		options: RadioOption[];
		value?: string;
		/** A list is one choice per line; segments are short words side by side, such as full, calm, off. */
		layout?: 'list' | 'segments';
		hint?: string;
		error?: string | null;
		legendHidden?: boolean;
		disabled?: boolean;
		required?: boolean;
		onchange?: (value: string) => void;
		class?: string;
	}

	let {
		legend,
		name,
		options,
		value = $bindable(''),
		layout = 'list',
		hint,
		error,
		legendHidden = false,
		disabled = false,
		required = false,
		onchange,
		class: className
	}: Props = $props();

	const uid = $props.id();
	const hintId = $derived(`${uid}-hint`);
	const errorId = $derived(`${uid}-error`);

	function choose(option: RadioOption) {
		value = option.value;
		onchange?.(option.value);
	}
</script>

<!--
	@component
	One choice among a few, as native radio buttons in one group: the arrow keys
	move through it and the value goes with the form. The legend names the
	choice. In the segmented layout the options are short words side by side and
	the chosen one carries a tick as well as its colour.
-->
<fieldset
	role="radiogroup"
	class={['group', className]}
	aria-describedby={joinIds(hint && hintId, error && errorId)}
	aria-invalid={error ? 'true' : undefined}
	aria-required={required ? 'true' : undefined}
	{disabled}
>
	<legend class={legendHidden ? 'sr-only' : 'legend'}>{legend}</legend>
	{#if hint}
		<p id={hintId} class="hint">{hint}</p>
	{/if}
	<div class="options" data-layout={layout}>
		{#each options as option (option.value)}
			<label class="option" data-disabled={option.disabled || disabled || undefined}>
				<input
					type="radio"
					{name}
					value={option.value}
					checked={value === option.value}
					disabled={option.disabled}
					{required}
					class="native"
					onchange={() => choose(option)}
				/>
				{#if layout === 'list'}
					<span class="dot" aria-hidden="true"></span>
				{:else}
					<span class="tick" aria-hidden="true"><Icon name="check" size="sm" /></span>
				{/if}
				<span class="text">
					<span>{option.label}</span>
					{#if option.hint && layout === 'list'}
						<span class="hint">{option.hint}</span>
					{/if}
				</span>
			</label>
		{/each}
	</div>
	{#if error}
		<p id={errorId} class="error">
			<Icon name="error" size="sm" />
			<span>{error}</span>
		</p>
	{/if}
</fieldset>

<style>
	.group {
		display: grid;
		gap: 0.375rem;
		min-width: 0;
		margin: 0;
		padding: 0;
		border: 0;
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

	.options {
		display: flex;
		flex-direction: column;
	}

	.options[data-layout='segments'] {
		flex-flow: row wrap;
		gap: 0.5rem;
	}

	.option {
		position: relative;
		display: flex;
		align-items: flex-start;
		gap: 0.75rem;
		min-height: 3rem;
		padding-block: 0.75rem;
		cursor: pointer;
	}

	.option[data-disabled] {
		color: var(--ink-muted);
		cursor: not-allowed;
	}

	.text {
		display: grid;
	}

	/* The list: a round radio button, drawn by the dot that follows the input. */
	.options[data-layout='list'] .native {
		appearance: none;
		flex: none;
		width: 1.5rem;
		height: 1.5rem;
		margin: 0;
		border: 2px solid var(--line-strong);
		border-radius: 9999px;
		background-color: var(--surface-raised);
		cursor: inherit;
		transition:
			background-color var(--motion-duration-press) var(--motion-ease-out),
			border-color var(--motion-duration-press) var(--motion-ease-out);
	}

	.options[data-layout='list'] .native:checked {
		border-color: var(--accent-deep);
		background-color: var(--accent);
	}

	.options[data-layout='list'] .native:disabled {
		border-color: var(--line);
		background-color: var(--surface-sunken);
	}

	.dot {
		position: absolute;
		inset-block-start: 1.25rem;
		inset-inline-start: 0.5rem;
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 9999px;
		background-color: var(--accent-ink);
		opacity: 0;
		transform: scale(0.4);
		transition:
			opacity var(--motion-duration-press) var(--motion-ease-out),
			transform var(--motion-duration-press) var(--motion-ease-out);
		pointer-events: none;
	}

	.native:checked ~ .dot {
		opacity: 1;
		transform: none;
	}

	/* The segments: the input is there for the keyboard and the form, and the label is the target. */
	.options[data-layout='segments'] .option {
		align-items: center;
		min-height: 2.5rem;
		padding: 0 1rem;
		border: 2px solid var(--line-strong);
		border-radius: var(--radius-control);
		background-color: var(--surface-raised);
		font-weight: 700;
		transition:
			background-color var(--motion-duration-press) var(--motion-ease-out),
			border-color var(--motion-duration-press) var(--motion-ease-out);
	}

	.options[data-layout='segments'] .option:has(.native:checked) {
		border-color: var(--accent-deep);
		background-color: var(--accent-tint);
		color: var(--accent-text);
	}

	.options[data-layout='segments'] .option:has(.native:focus-visible) {
		outline: 3px solid var(--focus);
		outline-offset: 2px;
	}

	.options[data-layout='segments'] .option[data-disabled],
	.options[data-layout='segments'] .option[data-disabled]:has(.native:checked) {
		border-color: var(--line);
		background-color: var(--surface-sunken);
		color: var(--ink-muted);
	}

	.options[data-layout='segments'] .native {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: 0;
		opacity: 0;
	}

	.tick {
		display: none;
	}

	.options[data-layout='segments'] .option:has(.native:checked) .tick {
		display: grid;
		margin-inline-end: -0.25rem;
	}
</style>
