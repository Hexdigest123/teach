<script lang="ts">
	import type { Snippet } from 'svelte';
	import { tick } from 'svelte';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import Button from './Button.svelte';
	import type { IconName } from './icons.ts';
	import {
		createTypeBuffer,
		isNavigationKey,
		isTypingKey,
		moveIndex,
		typeahead
	} from './list-navigation.ts';
	import { setMenuContext } from './menu-context.ts';
	import { placePopover } from './popover-position.ts';

	interface Props {
		/** What the menu is, such as "Language": the name of the button and of the menu. */
		label: string;
		/** The choice or the person that the button shows, such as "Deutsch". It joins the name of the button. */
		value?: string;
		icon?: IconName;
		/**
		 * The button shows its icon alone below the large breakpoint and its value from it up, so
		 * that the header fits on a phone and on half a screen.
		 */
		valueWhenWide?: boolean;
		/** The button's own content in place of the icon and the value, such as an avatar. */
		trigger?: Snippet;
		align?: 'start' | 'end';
		/** The menu is for controls that only work with JavaScript: it waits until the page is interactive. */
		needsScript?: boolean;
		disabled?: boolean;
		class?: string;
		/** The MenuItem components. */
		children: Snippet;
	}

	let {
		label,
		value,
		icon,
		valueWhenWide = true,
		trigger,
		align = 'end',
		needsScript = true,
		disabled = false,
		class: className,
		children
	}: Props = $props();

	const hydrated = useHydrated();
	const uid = $props.id();

	let open = $state(false);
	let wrapper = $state<HTMLElement | null>(null);
	// The button is the one the Button component draws inside.
	const button = $derived(wrapper?.querySelector<HTMLButtonElement>('button.menu-button') ?? null);
	let panel = $state<HTMLElement | null>(null);
	const buffer = createTypeBuffer();

	const name = $derived(value ? `${label}: ${value}` : label);

	function items(): HTMLElement[] {
		if (!panel) return [];
		return [...panel.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
	}

	function isEnabled(item: HTMLElement): boolean {
		return !item.hasAttribute('disabled') && item.getAttribute('aria-disabled') !== 'true';
	}

	async function show(focus: 'first' | 'last' | 'checked' = 'checked') {
		if (!panel || !button || open) return;
		panel.showPopover();
		open = true;
		placePopover(button, panel, { align });
		await tick();
		const all = items();
		const enabled = all.map(isEnabled);
		const checked = all.findIndex((item) => item.getAttribute('aria-checked') === 'true');
		const index =
			focus === 'last'
				? moveIndex('End', -1, enabled)
				: focus === 'checked' && checked !== -1
					? checked
					: moveIndex('Home', -1, enabled);
		all[index]?.focus();
	}

	function hide(returnFocus = true) {
		if (!open || !panel) return;
		const focusWasInside = panel.contains(document.activeElement);
		panel.hidePopover();
		open = false;
		delete panel.dataset.placed;
		buffer.clear();
		if (returnFocus && focusWasInside) button?.focus();
	}

	setMenuContext({ close: () => hide() });

	function onButtonClick() {
		if (open) hide();
		else void show();
	}

	function onButtonKeydown(event: KeyboardEvent) {
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			void show('first');
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			void show('last');
		}
	}

	function onPanelKeydown(event: KeyboardEvent) {
		const all = items();
		const enabled = all.map(isEnabled);
		const current = all.indexOf(document.activeElement as HTMLElement);
		if (event.key === 'Escape') {
			event.preventDefault();
			hide();
		} else if (event.key === 'Tab') {
			// The menu is left with the key; the focus goes on from the button.
			hide(false);
			button?.focus();
		} else if (isNavigationKey(event.key)) {
			event.preventDefault();
			all[moveIndex(event.key, current, enabled, true)]?.focus();
		} else if (isTypingKey(event)) {
			const found = typeahead(
				buffer.add(event.key),
				all.map((item) => item.textContent?.trim() ?? ''),
				enabled,
				current
			);
			if (found !== -1) all[found]?.focus();
		}
	}

	function onWindowPointerdown(event: PointerEvent) {
		if (!open) return;
		const target = event.target as Node;
		if (panel?.contains(target) || button?.contains(target)) return;
		hide(false);
	}

	function reposition() {
		if (open && panel && button) placePopover(button, panel, { align });
	}
</script>

<!--
	@component
	A button that opens a menu: a short list of actions, links or choices, in
	the top layer next to the button. Arrow keys, Home, End and typing move
	through it, Escape and a click outside close it, and the focus goes back
	to the button. The items are MenuItem components. A menu is not for
	forms: a choice among values to submit is a Select.
-->
<svelte:window onpointerdown={onWindowPointerdown} onresize={reposition} onscroll={reposition} />

<span bind:this={wrapper} class={['menu', className]}>
	<Button
		variant="quiet"
		type="button"
		icon={trigger ? undefined : icon}
		disabled={disabled || (needsScript && !hydrated.current)}
		aria-label={name}
		aria-haspopup="menu"
		aria-expanded={open}
		aria-controls="{uid}-menu"
		data-compact={trigger || (value && valueWhenWide) ? '' : undefined}
		class="menu-button"
		onclick={onButtonClick}
		onkeydown={onButtonKeydown}
	>
		{#if trigger}
			{@render trigger()}
		{:else if value}
			<span class={valueWhenWide ? 'hidden lg:inline' : undefined}>{value}</span>
		{/if}
	</Button>
	<div
		bind:this={panel}
		id="{uid}-menu"
		popover="manual"
		role="menu"
		aria-label={label}
		tabindex="-1"
		class="panel"
		data-align={align}
		onkeydown={onPanelKeydown}
	>
		{@render children()}
	</div>
</span>

<style>
	.menu {
		display: inline-block;
	}

	/*
	 * Below the large breakpoint the value is hidden and the button shows its icon or picture
	 * alone: then it is as narrow as a button with an icon alone, so that the header fits a
	 * screen 320 pixels wide (WCAG 1.4.10, reflow).
	 */
	@media (width < 64rem) {
		.menu :global(.menu-button[data-compact]) {
			min-width: var(--height);
			padding-inline: 0.375rem;
		}
	}

	/* While the menu is open its button keeps a tint. */
	.menu :global(.menu-button[aria-expanded='true']) {
		--fill: var(--accent-tint);
	}

	.panel {
		position: fixed;
		inset: auto;
		margin: 0;
		min-width: 12rem;
		max-width: calc(100vw - 1rem);
		overflow-y: auto;
		padding: 0.375rem;
		border: 2px solid var(--line);
		border-radius: var(--radius-card);
		background-color: var(--surface-raised);
		color: var(--ink);
		/* Sheets and menus are the only things that cast a shadow. */
		box-shadow:
			0 20px 25px -5px rgb(0 0 0 / 0.15),
			0 8px 10px -6px rgb(0 0 0 / 0.15);
	}

	.panel:popover-open:not([data-placed]) {
		visibility: hidden;
	}

	.panel:focus {
		outline: none;
	}
</style>
