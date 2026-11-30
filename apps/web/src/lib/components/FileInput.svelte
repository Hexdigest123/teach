<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';
	import { getFieldContext, joinIds } from './field-context.ts';
	import Icon from './Icon.svelte';
	import type { IconName } from './icons.ts';

	interface Props extends Omit<HTMLInputAttributes, 'size' | 'value' | 'type'> {
		/** Dense is for review and admin screens; study screens use regular. */
		size?: 'regular' | 'dense';
		/** Overrides what the Field around it says. */
		invalid?: boolean;
		/**
		 * A sentence that makes the picker a drop zone, such as "Drag files here or choose
		 * them": a large area that takes files dropped on it as well as a click.
		 */
		prompt?: string;
		/** The picture of the drop zone. */
		icon?: IconName;
		ref?: HTMLInputElement | null;
	}

	let {
		size = 'regular',
		invalid,
		prompt,
		icon = 'upload',
		ref = $bindable(null),
		class: className,
		id,
		disabled,
		'aria-describedby': describedby,
		...rest
	}: Props = $props();

	const field = getFieldContext();
	let dragging = $state(false);

	function over(event: DragEvent) {
		if (disabled) return;
		event.preventDefault();
		dragging = true;
	}

	/** Files dropped anywhere on the zone go to the picker, as if they had been chosen in it. */
	function drop(event: DragEvent) {
		dragging = false;
		if (disabled || ref === null || !event.dataTransfer?.files.length) return;
		event.preventDefault();
		ref.files = event.dataTransfer.files;
		ref.dispatchEvent(new Event('change', { bubbles: true }));
	}

	/** A click on the zone around the picker opens it, as a click on the picker does. */
	function open(event: MouseEvent) {
		if (disabled || event.target === ref) return;
		ref?.click();
	}
</script>

<!--
	@component
	The native file picker with the look of the controls. It has no `value`: a browser lets a
	page read the chosen files and clear the choice, and nothing else. Read the files from the
	`change` event, or let the form that holds it send them. Inside a Field it is labelled,
	described and marked invalid by it. With a `prompt` it is a drop zone: the picker stays the
	native one in the middle of it, so that it works from the keyboard and without JavaScript,
	and files dropped on the zone reach it as a choice.
-->
{#if prompt}
	<!-- The zone only widens what the picker inside it already does with a click and a drop. -->
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class={['zone', className]}
		data-size={size}
		data-dragging={dragging || undefined}
		data-disabled={disabled || undefined}
		data-invalid={(invalid ?? field?.invalid) || undefined}
		ondragenter={over}
		ondragover={over}
		ondragleave={() => (dragging = false)}
		ondrop={drop}
		onclick={open}
	>
		<span class="disc" aria-hidden="true"><Icon name={icon} size="xl" /></span>
		<span class="prompt">{prompt}</span>
		<input
			bind:this={ref}
			type="file"
			id={id ?? field?.id}
			class="picker"
			{disabled}
			aria-describedby={joinIds(describedby, field?.describedby)}
			aria-invalid={(invalid ?? field?.invalid) ? 'true' : undefined}
			{...rest}
		/>
	</div>
{:else}
	<input
		bind:this={ref}
		type="file"
		id={id ?? field?.id}
		class={['ui-control', 'file-input', className]}
		data-size={size}
		{disabled}
		aria-describedby={joinIds(describedby, field?.describedby)}
		aria-invalid={(invalid ?? field?.invalid) ? 'true' : undefined}
		{...rest}
	/>
{/if}

<style>
	/* In a field: the button of the picker sits in the middle of the field, with even room around it. */
	.file-input {
		padding: 0.25rem;
		cursor: pointer;
	}

	.file-input[data-size='dense'] {
		padding: 0.1875rem;
	}

	.file-input,
	.picker {
		color: var(--ink-muted);
		font: inherit;
		font-size: var(--text-caption);
	}

	.file-input::file-selector-button,
	.picker::file-selector-button {
		height: 2.25rem;
		margin-inline-end: 0.75rem;
		padding: 0 1rem;
		border: 2px solid var(--line-strong);
		border-block-end-width: 4px;
		border-radius: var(--radius-control);
		background-color: var(--surface-raised);
		color: var(--ink);
		font: inherit;
		font-size: 0.875rem;
		font-weight: 700;
		cursor: pointer;
	}

	.file-input[data-size='dense']::file-selector-button {
		height: 1.875rem;
		border-block-end-width: 3px;
	}

	.file-input:disabled::file-selector-button,
	.picker:disabled::file-selector-button {
		border-color: var(--line);
		border-block-end-width: 2px;
		background-color: var(--surface-sunken);
		color: var(--ink-muted);
		cursor: not-allowed;
	}

	/* The drop zone: a dashed area in the accent that fills when files are held over it. */
	.zone {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.75rem;
		padding: 2rem 1.25rem 1.5rem;
		border: 2px dashed var(--accent-deep);
		border-radius: var(--radius-card);
		background-color: color-mix(in oklab, var(--accent-tint) 55%, var(--surface-raised));
		text-align: center;
		cursor: pointer;
		transition:
			background-color var(--motion-duration-press) var(--motion-ease-out),
			border-color var(--motion-duration-press) var(--motion-ease-out);
	}

	.zone[data-size='dense'] {
		padding: 1.25rem 1rem 1rem;
	}

	.zone:hover,
	.zone[data-dragging] {
		background-color: var(--accent-tint);
	}

	.zone[data-dragging] {
		border-style: solid;
	}

	.zone:has(.picker:focus-visible) {
		outline: 3px solid var(--focus);
		outline-offset: 2px;
	}

	.zone[data-invalid] {
		border-color: var(--danger-deep);
	}

	.zone[data-disabled] {
		border-color: var(--line);
		background-color: var(--surface-sunken);
		cursor: not-allowed;
	}

	.disc {
		--icon-size-xl: 1.75rem;

		display: grid;
		place-items: center;
		width: 3.5rem;
		height: 3.5rem;
		border: 2px solid color-mix(in oklab, var(--accent-deep), black 35%);
		border-block-end-width: 4px;
		border-radius: 50%;
		background-color: var(--accent-deep);
		color: var(--on-deep);
	}

	.zone[data-disabled] .disc {
		border-color: var(--line);
		background-color: var(--surface-sunken);
		color: var(--ink-muted);
	}

	.prompt {
		max-width: 40ch;
		color: var(--ink);
		font-weight: 700;
	}

	/* A share of the zone, not the browser's own width for the picker, so that it narrows on a phone. */
	.picker {
		width: min(100%, 22rem);
		cursor: pointer;
	}

	.picker:focus-visible {
		outline: none;
	}
</style>
