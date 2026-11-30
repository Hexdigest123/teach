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
	A native button with the chunky look: a border and a lower edge in the deep
	shade of its colour. It sinks when pressed and is flat when disabled. While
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
	<!-- eslint-disable svelte/no-navigation-without-resolve -- the caller resolves the address -->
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
	<!-- eslint-enable svelte/no-navigation-without-resolve -->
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
		text-decoration: none;
		cursor: pointer;
		transition:
			transform var(--motion-duration-press) var(--motion-ease-out),
			box-shadow var(--motion-duration-press) var(--motion-ease-out);
	}

	.button[data-full] {
		display: flex;
		width: 100%;
	}

	/* An icon alone is as wide as it is high. */
	.button[data-icon-only] {
		min-width: 3rem;
		padding: 0;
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

	.button[data-variant='quiet']:hover:not(:disabled):not([aria-disabled='true']) {
		--fill: var(--accent-tint);
	}

	.button[data-size='dense'] {
		--depth: 2px;
		min-height: 2rem;
		padding: 0 0.75rem;
		border-radius: var(--radius-control);
		font-size: 0.875rem;
	}

	.button[data-size='dense'][data-icon-only] {
		min-width: 2rem;
		padding: 0;
	}

	.button[data-variant='quiet'][data-size='dense'] {
		--depth: 0px;
	}

	.button:active:not(:disabled):not([aria-disabled='true']) {
		transform: translateY(calc(var(--depth) - 1px));
		box-shadow: 0 1px 0 var(--edge);
	}

	.button[data-variant='quiet']:active:not(:disabled):not([aria-disabled='true']) {
		transform: none;
		box-shadow: none;
	}

	.button:disabled,
	.button[aria-disabled='true'] {
		--fill: var(--surface-sunken);
		--edge: var(--line);
		--label: var(--ink-muted);
		box-shadow: none;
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
