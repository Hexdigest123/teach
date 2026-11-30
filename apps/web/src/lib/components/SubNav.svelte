<script lang="ts">
	import Icon from './Icon.svelte';
	import type { SubNavItem } from './types.ts';

	interface Props {
		/** What the navigation is, for assistive technology, such as "Administration". */
		label: string;
		items: SubNavItem[];
		/** Dense is for review and admin screens; settings and study screens use regular. */
		size?: 'regular' | 'dense';
		/** On a phone the items stay in one row that scrolls sideways, instead of wrapping to more rows. */
		scroll?: boolean;
		/** Quiet: the sections of a part of an area, under the navigation of the area. No frame of its own. */
		tone?: 'framed' | 'quiet';
		class?: string;
	}

	let {
		label,
		items,
		size = 'regular',
		scroll = false,
		tone = 'framed',
		class: className
	}: Props = $props();

	let track = $state<HTMLElement>();
	let before = $state(false);
	let after = $state(false);

	function measure() {
		if (!track) return;
		before = track.scrollLeft > 1;
		after = track.scrollLeft + track.clientWidth < track.scrollWidth - 1;
	}

	// A row that scrolls brings the open item into sight, and each end that hides an item fades
	// out, so that it is plain that the row moves.
	$effect(() => {
		const row = track;
		if (!row) return;
		void items;
		const open = row.querySelector<HTMLElement>('[aria-current="page"]');
		if (open && row.scrollWidth > row.clientWidth) {
			row.scrollLeft = open.offsetLeft - (row.clientWidth - open.offsetWidth) / 2;
		}
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(row);
		return () => observer.disconnect();
	});
</script>

<!--
	@component
	The sections of one area, side by side, such as invitations and the audit log
	of the admin area. Links, not tabs: each section is its own page, so the
	back button, the address and the keyboard work as they do everywhere. The
	links stand in the navigation without a list around them, so that the list
	items of a page are the page's own.
-->
<nav aria-label={label} class={['subnav', className]} data-size={size} data-tone={tone}>
	<div
		bind:this={track}
		class="track"
		data-scroll={scroll || undefined}
		data-before={before || undefined}
		data-after={after || undefined}
		onscroll={measure}
	>
		{#each items as item (item.href)}
			<a href={item.href} aria-current={item.current ? 'page' : undefined} class="item">
				{#if item.icon}<Icon name={item.icon} size={size === 'dense' ? 'sm' : 'md'} />{/if}
				{item.label}
			</a>
		{/each}
	</div>
</nav>

<style>
	/*
	 * One bar, like a card, with the sections side by side; every label and icon sits on the same
	 * middle line. When they do not fit they wrap inside the bar, or, with `scroll` on a phone,
	 * stay on one line that moves sideways. The open one is lifted out in the accent.
	 */
	.subnav {
		width: fit-content;
		max-width: 100%;
		border: 2px solid var(--line);
		border-block-end-width: 4px;
		border-radius: calc(var(--radius-control) + 0.3125rem);
		background-color: var(--surface-raised);
	}

	.subnav[data-tone='quiet'] {
		border-color: transparent;
		background-color: transparent;
	}

	.track {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
		padding: 0.3125rem;
	}

	.subnav[data-tone='quiet'] .track {
		padding-inline: 0;
	}

	.subnav[data-size='dense'] .track {
		gap: 0.125rem;
	}

	@media (max-width: 40rem) {
		.track[data-scroll] {
			flex-wrap: nowrap;
			overflow-x: auto;
			overscroll-behavior-x: contain;
			scrollbar-width: none;
		}

		.track[data-scroll]::-webkit-scrollbar {
			display: none;
		}

		.track[data-scroll][data-after] {
			mask-image: linear-gradient(to right, black calc(100% - 3rem), transparent);
		}

		.track[data-scroll][data-before] {
			mask-image: linear-gradient(to left, black calc(100% - 3rem), transparent);
		}

		.track[data-scroll][data-before][data-after] {
			mask-image: linear-gradient(
				to right,
				transparent,
				black 3rem,
				black calc(100% - 3rem),
				transparent
			);
		}
	}

	.item {
		display: inline-flex;
		flex: none;
		align-items: center;
		gap: 0.5rem;
		min-height: 3rem;
		padding-inline: 0.875rem;
		border: 2px solid transparent;
		border-radius: var(--radius-control);
		color: var(--ink);
		font-weight: 700;
		line-height: 1;
		white-space: nowrap;
		transition: background-color var(--motion-duration-press) var(--motion-ease-out);
	}

	/* Inside a row that scrolls, the ring is drawn within the item so that it is not cut off. */
	.item:focus-visible {
		outline-offset: -4px;
	}

	.subnav[data-size='dense'] .item {
		gap: 0.375rem;
		min-height: 2.5rem;
		padding-inline: 0.5625rem;
		font-size: 0.9375rem;
	}

	.item:hover {
		background-color: var(--surface-sunken);
	}

	.item[aria-current='page'] {
		border-color: var(--accent-deep);
		border-block-end-width: 3px;
		background-color: var(--accent-tint);
		color: var(--accent-text);
	}

	.subnav[data-tone='quiet'] .item[aria-current='page'] {
		background-color: var(--surface-raised);
	}
</style>
