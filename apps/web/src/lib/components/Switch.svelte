<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';
	import Icon from './Icon.svelte';
	import { getFieldContext, joinIds } from './field-context.ts';

	interface Props extends Omit<HTMLInputAttributes, 'type' | 'size' | 'children'> {
		label: string;
		/** Help under the label, read after it. */
		hint?: string;
		checked?: boolean;
		ref?: HTMLInputElement | null;
	}

	let {
		label,
		hint,
		checked = $bindable(false),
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
	A setting that is on or off and takes effect as it is set. It is a native
	checkbox that says it is a switch. On is shown by the position of the knob,
	by the fill and by a tick in the knob, never by colour alone. A choice of
	three, such as the game elements, is a RadioGroup.
-->
<div class={['choice', className]}>
	<label class="row">
		<span class="track">
			<input
				bind:this={ref}
				bind:checked
				type="checkbox"
				role="switch"
				id={id ?? field?.id}
				class="native"
				aria-describedby={joinIds(describedby, hint && hintId, field?.describedby)}
				{...rest}
			/>
			<span class="knob" aria-hidden="true"><Icon name="check" size="sm" /></span>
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
		align-items: center;
		gap: 0.75rem;
		min-height: 3rem;
		padding-block: 0.625rem;
		cursor: pointer;
	}

	.track {
		position: relative;
		flex: none;
		width: 3rem;
		height: 1.75rem;
	}

	.native {
		appearance: none;
		width: 100%;
		height: 100%;
		margin: 0;
		border: 2px solid var(--line-strong);
		border-radius: 9999px;
		background-color: var(--surface-sunken);
		cursor: pointer;
		transition:
			background-color var(--motion-duration-press) var(--motion-ease-out),
			border-color var(--motion-duration-press) var(--motion-ease-out);
	}

	.native:checked {
		border-color: var(--accent-deep);
		background-color: var(--accent);
	}

	.native:disabled {
		border-color: var(--line);
		cursor: not-allowed;
	}

	/* The knob: the colour of the edge when off, dark ink with a tick when on. */
	.knob {
		position: absolute;
		inset-block-start: 0.25rem;
		inset-inline-start: 0.25rem;
		display: grid;
		place-items: center;
		width: 1.25rem;
		height: 1.25rem;
		border-radius: 9999px;
		background-color: var(--line-strong);
		color: transparent;
		transition:
			transform var(--motion-duration-panel) var(--motion-ease-spring),
			background-color var(--motion-duration-press) var(--motion-ease-out);
		pointer-events: none;
	}

	.native:checked + .knob {
		background-color: var(--accent-ink);
		color: var(--accent);
		transform: translateX(1.25rem);
	}

	:global([dir='rtl']) .native:checked + .knob {
		transform: translateX(-1.25rem);
	}

	.native:disabled + .knob {
		background-color: var(--line);
	}

	.native:disabled:checked + .knob {
		background-color: var(--ink-muted);
		color: var(--surface-sunken);
	}

	.native:disabled:checked {
		background-color: var(--surface-sunken);
	}

	.hint {
		margin-inline-start: 3.75rem;
		margin-block-start: -0.5rem;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: var(--text-caption--line-height);
	}
</style>
