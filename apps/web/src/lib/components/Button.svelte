<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';

	interface Props extends HTMLButtonAttributes {
		/** Primary: the one main action. Quiet: an action that should not compete. */
		variant?: 'primary' | 'secondary' | 'danger' | 'quiet';
		/** Dense is for review and admin screens; study screens use regular. */
		size?: 'regular' | 'dense';
		children: Snippet;
	}

	let {
		variant = 'primary',
		size = 'regular',
		type = 'button',
		children,
		...rest
	}: Props = $props();
</script>

<!--
	@component
	A native button with the chunky look: a border and a lower edge in the deep
	shade of its colour. It sinks when pressed and is flat when disabled.
-->
<button class="button" data-variant={variant} data-size={size} {type} {...rest}>
	{@render children()}
</button>

<style>
	.button {
		--fill: var(--accent);
		--edge: var(--accent-deep);
		--label: var(--accent-ink);
		--depth: 4px;

		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
		min-height: 3rem;
		/* The lower edge is drawn outside the box, so the box leaves room for it. */
		margin-block-end: var(--depth);
		padding: 0 1.25rem;
		border: 2px solid var(--edge);
		border-radius: var(--radius-card);
		background-color: var(--fill);
		box-shadow: 0 var(--depth) 0 var(--edge);
		color: var(--label);
		font-weight: 700;
		line-height: 1.2;
		cursor: pointer;
		transition:
			transform var(--motion-duration-press) var(--motion-ease-out),
			box-shadow var(--motion-duration-press) var(--motion-ease-out);
	}

	.button[data-variant='secondary'] {
		--fill: var(--surface-raised);
		--edge: var(--line-strong);
		--label: var(--ink);
	}

	.button[data-variant='danger'] {
		--fill: var(--danger);
		--edge: var(--danger-deep);
		--label: var(--danger-ink);
	}

	/* Quiet has no body: only its label, and a tint when pointed at. */
	.button[data-variant='quiet'] {
		--fill: transparent;
		--edge: transparent;
		--label: var(--accent-text);
		--depth: 0px;
	}

	.button[data-variant='quiet']:hover:not(:disabled) {
		--fill: var(--accent-tint);
	}

	.button[data-size='dense'] {
		--depth: 2px;
		min-height: 2rem;
		padding: 0 0.75rem;
		border-radius: var(--radius-control);
		font-size: 0.875rem;
	}

	.button[data-variant='quiet'][data-size='dense'] {
		--depth: 0px;
	}

	.button:active:not(:disabled) {
		transform: translateY(calc(var(--depth) - 1px));
		box-shadow: 0 1px 0 var(--edge);
	}

	.button[data-variant='quiet']:active:not(:disabled) {
		transform: none;
		box-shadow: none;
	}

	.button:disabled {
		--fill: var(--surface-sunken);
		--edge: var(--line);
		--label: var(--ink-muted);
		box-shadow: none;
		cursor: not-allowed;
	}

	.button[data-variant='quiet']:disabled {
		--fill: transparent;
		--edge: transparent;
	}
</style>
