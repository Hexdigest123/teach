<script lang="ts">
	import Icon from './Icon.svelte';
	import type { SubNavItem } from './types.ts';

	interface Props {
		/** What the navigation is, for assistive technology, such as "Administration". */
		label: string;
		items: SubNavItem[];
		/** Dense is for review and admin screens; settings and study screens use regular. */
		size?: 'regular' | 'dense';
		class?: string;
	}

	let { label, items, size = 'regular', class: className }: Props = $props();
</script>

<!--
	@component
	The sections of one area, side by side, such as invitations and the audit log
	of the admin area. Links, not tabs: each section is its own page, so the
	back button, the address and the keyboard work as they do everywhere. The
	links stand in the navigation without a list around them, so that the list
	items of a page are the page's own.
-->
<nav aria-label={label} class={['subnav', className]} data-size={size}>
	{#each items as item (item.href)}
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the caller resolves the address -->
		<a href={item.href} aria-current={item.current ? 'page' : undefined} class="item">
			{#if item.icon}<Icon name={item.icon} />{/if}
			{item.label}
		</a>
	{/each}
</nav>

<style>
	.subnav {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		padding-block-end: 0.75rem;
		border-block-end: 2px solid var(--line);
	}

	.item {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 3rem;
		padding-inline: 1rem;
		border: 2px solid transparent;
		border-radius: var(--radius-control);
		color: var(--ink);
		font-weight: 700;
	}

	.subnav[data-size='dense'] .item {
		min-height: 2.5rem;
	}

	.item:hover {
		background-color: var(--surface-sunken);
	}

	.item[aria-current='page'] {
		border-color: var(--accent-deep);
		background-color: var(--accent-tint);
		color: var(--accent-text);
	}
</style>
