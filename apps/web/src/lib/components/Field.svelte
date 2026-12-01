<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from './Icon.svelte';
	import { joinIds, setFieldContext } from './field-context.ts';

	interface Props {
		label: string;
		/** Help that is there before anything goes wrong. */
		hint?: string;
		/** What is wrong and what to do about it. Marks the control invalid. */
		error?: string | null;
		/** Ids of other elements that describe the control, such as a paragraph above the form. */
		describedby?: string;
		/** The label is read by assistive technology and not shown, as for the switches in the header. */
		labelHidden?: boolean;
		/** The id of the control. Made up if left out. */
		id?: string;
		class?: string;
		children: Snippet;
	}

	let {
		label,
		hint,
		error,
		describedby,
		labelHidden = false,
		id,
		class: className,
		children
	}: Props = $props();

	const uid = $props.id();
	const controlId = $derived(id ?? `${uid}-control`);
	const hintId = $derived(`${uid}-hint`);
	const errorId = $derived(`${uid}-error`);

	setFieldContext({
		get id() {
			return controlId;
		},
		get describedby() {
			return joinIds(hint && hintId, error && errorId, describedby);
		},
		get invalid() {
			return !!error;
		}
	});
</script>

<!--
	@component
	A label, a control, a hint and an error, tied together: the label points at
	the control, the control points at the hint and the error and says that it
	is invalid. The error is an alert, read out when it appears. The Input,
	Select and Textarea inside it find all of this on their own. A choice among several controls is a RadioGroup, which has a
	legend of its own.
-->
<div class={['field', className]}>
	<label for={controlId} class={labelHidden ? 'sr-only' : 'label'}>{label}</label>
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
</div>

<style>
	/* One column as wide as the field: a long value is cut inside its control, never pushed past it. */
	.field {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 0.375rem;
		min-width: 0;
	}

	/*
	 * In a form-grid (controls.css) the field takes four rows of the form as a subgrid: the
	 * labels, hints, controls and errors of the fields side by side each share a row.
	 */
	:global(.form-grid) > .field {
		grid-row: span 4;
		grid-template-rows: subgrid;
	}

	:global(.form-grid) > .field > .label {
		grid-row: 1;
	}

	:global(.form-grid) > .field > .hint {
		grid-row: 2;
	}

	/* The control comes from another component, so it carries none of the classes of this one. */
	:global(.form-grid) > .field > :global(:not(label, .hint, .error)) {
		grid-row: 3;
	}

	:global(.form-grid) > .field > .error {
		grid-row: 4;
	}

	.label {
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

	/* The icon sits on the first line of the message, whatever its length. */
	.error :global(.ui-icon) {
		margin-block-start: 0.1875rem;
	}
</style>
