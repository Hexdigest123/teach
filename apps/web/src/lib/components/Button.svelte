<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import Icon from './Icon.svelte';
	import type { IconName } from './icons.ts';

	interface Base extends Omit<HTMLButtonAttributes, 'children'> {
		/** Primary: the one main action. Quiet: an action that should not compete. */
		variant?: 'primary' | 'secondary' | 'danger' | 'quiet';
		/** Dense is for review and admin screens; study screens use regular. */
		size?: 'regular' | 'dense';
		/** Takes the whole width of its row. */
		fullWidth?: boolean;
		/** The action is under way: the button shows it, says it is busy and cannot be pressed again. */
		loading?: boolean;
		/** An icon before the label. */
		icon?: IconName;
		/** An icon after the label. */
		iconEnd?: IconName;
		/** Makes the button a link that looks like one: for an action that leads to another page. */
		href?: string;
	}

	/** A button has a label, or it is an icon alone and then it has an accessible name. */
	type Props = Base &
		({ children: Snippet } | { children?: undefined; icon: IconName; 'aria-label': string });

	let {
		variant = 'primary',
		size = 'regular',
		fullWidth = false,
		loading = false,
		icon,
		iconEnd,
		href,
		type = 'button',
		disabled = false,
		class: className,
		children,
		...rest
	}: Props = $props();

	const inactive = $derived(disabled || loading);
	const iconSize = $derived(size === 'dense' ? 'sm' : 'md');
</script>

<!--
	@component
	A native button with the chunky look: a border and a thicker lower edge.
	Primary and danger are the deep shade of their colour with a white label and
	a darker edge; secondary is raised white with a grey edge. It is exactly as
	high as a field of its size. It sinks when pressed and is flat when disabled. While
	it loads it is disabled and says so. With an href it is a link that looks
	like a button, for an action that leads to another page.
-->
{#snippet content()}
	{#if loading}
		<span class="spin"><Icon name="loading" size={iconSize} /></span>
	{:else if icon}
		<Icon name={icon} size={iconSize} />
	{/if}
	{#if children}{@render children()}{/if}
	{#if iconEnd}<Icon name={iconEnd} size={iconSize} />{/if}
{/snippet}

{#if href !== undefined}
	<!-- A link that cannot be followed has no address: it is announced as unavailable. -->
	<a
		class={['button', className]}
		data-variant={variant}
		data-size={size}
		data-full={fullWidth || undefined}
		data-icon-only={!children || undefined}
		data-loading={loading || undefined}
		href={inactive ? undefined : href}
		role={inactive ? 'link' : undefined}
		aria-disabled={inactive ? 'true' : undefined}
		aria-busy={loading || undefined}
		{...rest as Record<string, unknown>}
	>
		{@render content()}
	</a>
{:else}
	<button
		class={['button', className]}
		data-variant={variant}
		data-size={size}
		data-full={fullWidth || undefined}
		data-icon-only={!children || undefined}
		data-loading={loading || undefined}
		{type}
		disabled={inactive}
		aria-busy={loading || undefined}
		{...rest}
	>
		{@render content()}
	</button>
{/if}

<style>
	/*
	 * --height is the whole button and the height of a field of the same size (controls.css),
	 * so that a button beside an input or a select lines up with it at the top and at the
	 * bottom. The lower edge is the lower border, drawn inside that height: the whole of what
	 * is seen can be pressed. Pressed, the edge thins and the body sinks onto it; the height
	 * stays, so nothing around it moves.
	 */
	.button {
		--fill: var(--accent-deep);
		--edge: color-mix(in oklab, var(--accent-deep), black 35%);
		--label: var(--on-deep);
		--depth: 4px;
		--height: 3rem;

		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
		min-height: var(--height);
		padding: 0 1.25rem;
		border: 2px solid var(--edge);
		border-block-end-width: var(--depth);
		border-radius: var(--radius-card);
		background-color: var(--fill);
		color: var(--label);
		font-weight: 700;
		line-height: 1.2;
		text-decoration: none;
		cursor: pointer;
		transition:
			transform var(--motion-duration-press) var(--motion-ease-out),
			border-width var(--motion-duration-press) var(--motion-ease-out),
			filter var(--motion-duration-press) var(--motion-ease-out);
	}

	.button:hover:not(:disabled):not([aria-disabled='true']):not([data-variant='quiet']) {
		filter: brightness(1.06);
	}

	.button[data-full] {
		display: flex;
		width: 100%;
	}

	/* An icon alone is as wide as the whole button is high. */
	.button[data-icon-only] {
		min-width: var(--height);
		padding: 0;
	}

	.button[data-variant='secondary'] {
		--fill: var(--surface-raised);
		--edge: var(--line-strong);
		--label: var(--ink);
	}

	.button[data-variant='danger'] {
		--fill: var(--danger-deep);
		--edge: color-mix(in oklab, var(--danger-deep), black 35%);
		--label: var(--on-deep);
	}

	/* Quiet has no body: only its label, and a tint when pointed at. Its border stays even, so the label sits in the middle. */
	.button[data-variant='quiet'] {
		--fill: transparent;
		--edge: transparent;
		--label: var(--accent-text);
		--depth: 2px;
	}

	.button[data-variant='quiet']:hover:not(:disabled):not([aria-disabled='true']) {
		--fill: var(--accent-tint);
	}

	/* Dense is as high as a dense field, 40 px, in tables and toolbars alike. */
	.button[data-size='dense'] {
		--depth: 3px;
		--height: 2.5rem;
		padding: 0 0.875rem;
		border-radius: var(--radius-control);
		font-size: 0.875rem;
	}

	.button[data-size='dense'][data-icon-only] {
		padding: 0;
	}

	.button[data-variant='quiet'][data-size='dense'] {
		--depth: 2px;
	}

	.button:active:not(:disabled):not([aria-disabled='true']):not([data-variant='quiet']) {
		border-block-end-width: 2px;
		transform: translateY(calc(var(--depth) - 2px));
	}

	/* Flat: the edge is as thin as the rest of the border. */
	.button:disabled,
	.button[aria-disabled='true'] {
		/* Flat, a faint step off the card, and muted ink, the same in both themes. The sunken surface
			is darker than a card in the dark theme and made a disabled button look like the strongest one. */
		--fill: color-mix(in srgb, var(--ink) 8%, var(--surface-raised));
		--edge: transparent;
		--label: color-mix(in srgb, var(--ink) 60%, var(--surface-raised));
		border-block-end-width: 2px;
		cursor: not-allowed;
	}

	.button[data-variant='quiet']:disabled,
	.button[data-variant='quiet'][aria-disabled='true'] {
		--fill: transparent;
		--edge: transparent;
	}

	/* A button that is busy shows the wait cursor, not the one for what is not allowed. */
	.button[data-loading] {
		cursor: progress;
	}

	.spin {
		display: flex;
		animation: button-spin 1s linear infinite;
	}

	@keyframes button-spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
