<script lang="ts">
	import Icon from '../Icon.svelte';
	import RenderedContent from '../RenderedContent.svelte';
	import AnswerGroup from './AnswerGroup.svelte';
	import type { ChoiceOption, ChoiceValue } from './types.ts';

	interface Props {
		legend: string;
		options: ChoiceOption[];
		/** One option, or any number of them. */
		mode?: 'single' | 'multiple';
		/** The ids of the chosen options. */
		value?: ChoiceValue;
		onchange?: (value: ChoiceValue) => void;
		hint?: string;
		error?: string | null;
		legendHidden?: boolean;
		disabled?: boolean;
		/** Shown, and kept as it is. */
		readonly?: boolean;
		class?: string;
	}

	let {
		legend,
		options,
		mode = 'single',
		value = $bindable([]),
		onchange,
		hint,
		error,
		legendHidden = false,
		disabled = false,
		readonly = false,
		class: className
	}: Props = $props();

	const uid = $props.id();

	function toggle(option: ChoiceOption, checked: boolean) {
		if (readonly) return;
		const next =
			mode === 'single'
				? [option.id]
				: checked
					? [...value.filter((id) => id !== option.id), option.id]
					: value.filter((id) => id !== option.id);
		value = next;
		onchange?.(next);
	}
</script>

<!--
	@component
	One or several of a list of options, drawn as large tiles. Native radio
	buttons or check boxes in one group, so the arrow keys, the space bar and
	the form behave as the browser does them. The chosen tile carries a tick as
	well as its colour.
-->
<AnswerGroup {legend} {hint} {error} {legendHidden} {disabled} class={className}>
	<div class="tiles">
		{#each options as option (option.id)}
			{@const chosen = value.includes(option.id)}
			<label
				class="tile"
				data-chosen={chosen || undefined}
				data-disabled={option.disabled || disabled || undefined}
				data-readonly={readonly || undefined}
			>
				<input
					type={mode === 'single' ? 'radio' : 'checkbox'}
					name={uid}
					value={option.id}
					checked={chosen}
					disabled={option.disabled}
					class="native"
					onclick={(event) => {
						if (readonly) event.preventDefault();
					}}
					onchange={(event) => toggle(option, event.currentTarget.checked)}
				/>
				<span class="mark" data-shape={mode === 'single' ? 'round' : 'square'} aria-hidden="true">
					{#if chosen}<Icon name="check" size="sm" />{/if}
				</span>
				<span class="text">
					<span>
						{#if option.html}<RenderedContent html={option.html} />{:else}{option.label}{/if}
					</span>
					{#if option.hint}<span class="note">{option.hint}</span>{/if}
				</span>
			</label>
		{/each}
	</div>
</AnswerGroup>

<style>
	.tiles {
		display: grid;
		gap: 0.5rem;
	}

	.tile {
		position: relative;
		display: flex;
		align-items: center;
		gap: 0.75rem;
		min-height: 3.5rem;
		padding: 0.5rem 0.875rem;
		border: 2px solid var(--line-strong);
		border-radius: var(--radius-control);
		background-color: var(--surface-raised);
		cursor: pointer;
		transition:
			border-color var(--motion-duration-press) var(--motion-ease-out),
			background-color var(--motion-duration-press) var(--motion-ease-out);
	}

	.tile[data-chosen] {
		border-color: var(--accent-deep);
		background-color: var(--accent-tint);
	}

	.tile[data-disabled] {
		border-color: var(--line);
		background-color: var(--surface-sunken);
		color: var(--ink-muted);
		cursor: not-allowed;
	}

	.tile[data-readonly] {
		cursor: default;
	}

	.tile:has(.native:focus-visible) {
		outline: 3px solid var(--focus);
		outline-offset: 2px;
	}

	/* The native control stays in place for the keyboard, the form and assistive technology. */
	.native {
		position: absolute;
		inset: 0;
		margin: 0;
		opacity: 0;
		cursor: inherit;
	}

	.mark {
		display: grid;
		flex: none;
		place-items: center;
		width: 1.5rem;
		height: 1.5rem;
		border: 2px solid var(--line-strong);
		background-color: var(--surface-raised);
		color: var(--accent-ink);
	}

	.mark[data-shape='round'] {
		border-radius: 9999px;
	}

	.mark[data-shape='square'] {
		border-radius: 0.375rem;
	}

	.tile[data-chosen] .mark {
		border-color: var(--accent-deep);
		background-color: var(--accent);
	}

	.text {
		display: grid;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.note {
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: var(--text-caption--line-height);
	}
</style>
