<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import Input from '../Input.svelte';
	import Select from '../Select.svelte';
	import AnswerGroup from './AnswerGroup.svelte';
	import type { GapPart, GapsValue } from './types.ts';

	interface Props {
		legend: string;
		/** The text with its gaps, in order. */
		parts: GapPart[];
		/** What is in each gap, by the id of the gap. */
		value?: GapsValue;
		onchange?: (value: GapsValue) => void;
		hint?: string;
		error?: string | null;
		legendHidden?: boolean;
		disabled?: boolean;
		readonly?: boolean;
		class?: string;
	}

	let {
		legend,
		parts,
		value = $bindable({}),
		onchange,
		hint,
		error,
		legendHidden = false,
		disabled = false,
		readonly = false,
		class: className
	}: Props = $props();

	const gaps = $derived(parts.filter((part) => part.kind === 'gap'));

	function fill(id: string, text: string) {
		if (readonly) return;
		const next = { ...value, [id]: text };
		value = next;
		onchange?.(next);
	}

	const name = (id: string) =>
		m.answer_gap_label({
			position: gaps.findIndex((gap) => gap.id === id) + 1,
			total: gaps.length
		});
</script>

<!--
	@component
	A text with gaps in it (cloze). A gap with options is a list to pick from, a
	gap without is typed. Every gap is named by its place among the gaps, so
	that each can be found with a screen reader and with the keyboard.
-->
<AnswerGroup {legend} {hint} {error} {legendHidden} {disabled} class={className}>
	<!-- Not a paragraph: the list of a gap holds a div, which ends a paragraph in the HTML that the server sends. -->
	<div class="text">
		{#each parts as part, index (index)}
			{#if part.kind === 'text'}
				<span>{part.text}</span>
			{:else if part.options}
				<span class="gap" data-kind="choose">
					<Select
						aria-label={name(part.id)}
						value={value[part.id] ?? ''}
						options={[
							{ value: '', label: m.answer_gap_choose(), disabled: true },
							...part.options.map((option) => ({ value: option, label: option }))
						]}
						inline
						size="dense"
						{disabled}
						onchange={(next: string) => fill(part.id, next)}
						invalid={!!error}
					/>
				</span>
			{:else}
				<span class="gap" data-kind="type">
					<Input
						aria-label={name(part.id)}
						value={value[part.id] ?? ''}
						{disabled}
						{readonly}
						size="dense"
						autocomplete="off"
						autocapitalize="off"
						spellcheck={false}
						invalid={!!error}
						oninput={(event: Event & { currentTarget: HTMLInputElement }) =>
							fill(part.id, event.currentTarget.value)}
					/>
				</span>
			{/if}
		{/each}
	</div>
</AnswerGroup>

<style>
	.text {
		font-size: var(--text-task);
		line-height: 2.5;
		overflow-wrap: anywhere;
	}

	.gap {
		display: inline-block;
		margin-inline: 0.25rem;
		line-height: 1;
		vertical-align: middle;
	}

	.gap[data-kind='type'] {
		width: min(10rem, 100%);
	}
</style>
