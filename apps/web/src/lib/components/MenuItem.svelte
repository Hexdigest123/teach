<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';
	import Icon from './Icon.svelte';
	import type { IconName } from './icons.ts';
	import { getMenuContext } from './menu-context.ts';

	interface Base {
		icon?: IconName;
		/** A choice among several, such as a language: the chosen one is marked. */
		checked?: boolean;
		/** The choice is made by the click, so the menu closes. Off for items that keep the menu open. */
		closeOnSelect?: boolean;
		disabled?: boolean;
		class?: string;
		children: Snippet;
	}

	type Props = Base &
		(
			| (Omit<HTMLAnchorAttributes, 'children' | 'class'> & { href: string })
			| (Omit<HTMLButtonAttributes, 'children' | 'class'> & { href?: undefined })
		);

	let {
		icon,
		checked,
		closeOnSelect = true,
		disabled = false,
		class: className,
		children,
		href,
		onclick,
		...rest
	}: Props = $props();

	const menu = getMenuContext();
	const role = $derived(checked === undefined ? 'menuitem' : 'menuitemradio');

	function click(event: MouseEvent) {
		if (disabled) {
			event.preventDefault();
			return;
		}
		(onclick as ((event: MouseEvent) => void) | null | undefined)?.(event);
		if (closeOnSelect) menu?.close();
	}
</script>

<!--
	@component
	One entry of a Menu: a link when it has an href, a button otherwise, with
	an icon in front. With `checked` it is one choice of a group and the chosen
	one carries a check mark. Inside a form, type="submit" makes it send it.
-->
{#snippet content()}
	{#if icon}<Icon name={icon} />{/if}
	<span class="label">{@render children()}</span>
	{#if checked}<Icon name="check" class="mark" />{/if}
{/snippet}

{#if href !== undefined}
	<a
		{href}
		{role}
		tabindex="-1"
		aria-checked={checked}
		aria-disabled={disabled ? 'true' : undefined}
		class={['item', className]}
		{...rest as HTMLAnchorAttributes}
		onclick={click}
	>
		{@render content()}
	</a>
{:else}
	<button
		type="button"
		{...rest as HTMLButtonAttributes}
		{role}
		tabindex="-1"
		aria-checked={checked}
		{disabled}
		class={['item', className]}
		onclick={click}
	>
		{@render content()}
	</button>
{/if}

<style>
	.item {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		width: 100%;
		min-height: 2.75rem;
		padding: 0 0.75rem;
		border: 0;
		border-radius: var(--radius-control);
		background: transparent;
		color: var(--ink);
		font: inherit;
		font-weight: 500;
		text-align: start;
		text-decoration: none;
		white-space: nowrap;
		cursor: pointer;
	}

	.label {
		flex: 1;
	}

	.item:hover:not(:disabled):not([aria-disabled='true']),
	.item:focus-visible {
		background-color: var(--accent-tint);
		color: var(--accent-text);
	}

	.item:focus-visible {
		outline: 2px solid var(--focus);
		outline-offset: -2px;
	}

	.item[aria-checked='true'] {
		font-weight: 700;
	}

	.item :global(.mark) {
		color: var(--accent-text);
	}

	.item:disabled,
	.item[aria-disabled='true'] {
		color: var(--ink-muted);
		cursor: not-allowed;
	}
</style>
