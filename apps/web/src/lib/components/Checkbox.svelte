<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';
	import Icon from './Icon.svelte';
	import { getFieldContext, joinIds } from './field-context.ts';

	interface Props extends Omit<HTMLInputAttributes, 'type' | 'size' | 'children'> {
		label: string;
		/** Help under the label, read after it. */
		hint?: string;
		checked?: boolean;
		/** Dense is for review and admin screens; study screens use regular. */
		size?: 'regular' | 'dense';
		invalid?: boolean;
		ref?: HTMLInputElement | null;
	}

	let {
		label,
		hint,
		checked = $bindable(false),
		size = 'regular',
		invalid,
		ref = $bindable(null),
		class: className,
		id,
		'aria-describedby': describedby,
		...rest
	}: Props = $props();

	const uid = $props.id();
	const field = getFieldContext();
	const hintId = $derived(`${uid}-hint`);
</script>

<!--
	@component
	One choice that is on or off, as a native checkbox. The label is part of the
	target, so the whole line can be pressed. Without JavaScript it still
	submits with its form.
-->
<div class={['choice', className]} data-size={size}>
	<label class="row">
		<span class="box">
			<input
				bind:this={ref}
				bind:checked
				type="checkbox"
				id={id ?? field?.id}
				class="native"
				aria-describedby={joinIds(describedby, hint && hintId, field?.describedby)}
				aria-invalid={(invalid ?? field?.invalid) ? 'true' : undefined}
				{...rest}
			/>
			<span class="mark" aria-hidden="true"><Icon name="check" size="sm" /></span>
		</span>
		<span>{label}</span>
	</label>
	{#if hint}
		<p id={hintId} class="hint">{hint}</p>
	{/if}
</div>

<style>
	.row {
		display: flex;
		align-items: flex-start;
		gap: 0.75rem;
		min-height: 3rem;
		padding-block: 0.75rem;
		cursor: pointer;
	}

	.choice[data-size='dense'] .row {
		min-height: 2rem;
		padding-block: 0.25rem;
	}

	.box {
		position: relative;
		flex: none;
		width: 1.5rem;
		height: 1.5rem;
	}

	.native {
		appearance: none;
		width: 100%;
		height: 100%;
		margin: 0;
		border: 2px solid var(--line-strong);
		border-radius: 0.5rem;
		background-color: var(--surface-raised);
		cursor: pointer;
		transition:
			background-color var(--motion-duration-press) var(--motion-ease-out),
			border-color var(--motion-duration-press) var(--motion-ease-out);
	}

	.native:checked {
		border-color: var(--accent-deep);
		background-color: var(--accent);
	}

	.native[aria-invalid='true'] {
		border-color: var(--danger-deep);
	}

	.native:disabled {
		border-color: var(--line);
		background-color: var(--surface-sunken);
		cursor: not-allowed;
	}

	.mark {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		color: var(--accent-ink);
		opacity: 0;
		transform: scale(0.6);
		transition:
			opacity var(--motion-duration-press) var(--motion-ease-out),
			transform var(--motion-duration-press) var(--motion-ease-out);
		pointer-events: none;
	}

	.native:checked + .mark {
		opacity: 1;
		transform: none;
	}

	.native:disabled + .mark {
		color: var(--ink-muted);
	}

	.hint {
		margin-inline-start: 2.25rem;
		margin-block-start: -0.5rem;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: var(--text-caption--line-height);
	}

	.choice[data-size='dense'] .hint {
		margin-block-start: 0;
	}
</style>
