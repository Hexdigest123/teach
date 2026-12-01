<script lang="ts">
	import { tick } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import Icon from './Icon.svelte';
	import { getFieldContext, joinIds } from './field-context.ts';
	import {
		createTypeBuffer,
		isNavigationKey,
		isTypingKey,
		moveIndex,
		typeahead
	} from './list-navigation.ts';
	import { placePopover } from './popover-position.ts';
	import type { SelectGroup, SelectOption } from './types.ts';

	interface Props extends Omit<
		HTMLButtonAttributes,
		'size' | 'children' | 'value' | 'onchange' | 'type' | 'role' | 'name'
	> {
		value?: string | null;
		options: (SelectOption | SelectGroup)[];
		/** Sent with the form under this name. */
		name?: string;
		/** Dense is for review and admin screens; study screens use regular. */
		size?: 'regular' | 'dense';
		/** As wide as its longest option instead of the whole row, as in the header. */
		inline?: boolean;
		/** Overrides what the Field around it says. */
		invalid?: boolean;
		/** Called with the new value when a person chooses. */
		onchange?: (value: string) => void;
		ref?: HTMLButtonElement | null;
	}

	let {
		options,
		name,
		size = 'regular',
		inline = false,
		invalid,
		onchange,
		ref = $bindable(null),
		value = $bindable(),
		disabled = false,
		class: className,
		id,
		'aria-describedby': describedby,
		...rest
	}: Props = $props();

	const field = getFieldContext();
	const hydrated = useHydrated();
	const uid = $props.id();
	const listId = `${uid}-list`;
	const optionId = (index: number) => `${uid}-option-${index}`;

	interface Entry {
		option: SelectOption;
		group?: string;
	}

	// The options in one row for the keys, with the heading of the group they sit under.
	const entries = $derived<Entry[]>(
		options.flatMap((entry) =>
			'options' in entry
				? entry.options.map((option) => ({ option, group: entry.label }))
				: [{ option: entry }]
		)
	);
	const enabled = $derived(entries.map((entry) => !entry.option.disabled));

	// A native select shows its first option when nothing matches; so does this one.
	const selectedIndex = $derived.by(() => {
		const found = entries.findIndex((entry) => entry.option.value === value);
		return found !== -1 ? found : Math.max(0, enabled.indexOf(true));
	});
	const selected = $derived(entries[selectedIndex]?.option);

	let open = $state(false);
	let active = $state(-1);
	let panel = $state<HTMLElement | null>(null);
	const buffer = createTypeBuffer();

	async function show() {
		if (!panel || !ref || open || disabled) return;
		panel.showPopover();
		open = true;
		active = selectedIndex;
		placePopover(ref, panel, { align: 'start', matchWidth: true });
		await tick();
		scrollActiveIntoView();
	}

	function hide() {
		if (!open || !panel) return;
		panel.hidePopover();
		open = false;
		active = -1;
		delete panel.dataset.placed;
		buffer.clear();
	}

	function scrollActiveIntoView() {
		document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' });
	}

	function choose(index: number) {
		const entry = entries[index];
		if (!entry || entry.option.disabled) return;
		const changed = entry.option.value !== selected?.value;
		value = entry.option.value;
		hide();
		if (changed) onchange?.(entry.option.value);
	}

	function move(index: number) {
		if (index === -1) return;
		active = index;
		scrollActiveIntoView();
	}

	function onclick() {
		if (open) hide();
		else void show();
	}

	function onkeydown(event: KeyboardEvent) {
		if (!open) {
			if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
				event.preventDefault();
				void show();
			}
			return;
		}
		if (event.key === 'Escape') {
			event.preventDefault();
			hide();
		} else if (event.key === 'Tab') {
			hide();
		} else if (event.key === 'Enter' || event.key === ' ') {
			// The key chooses the active option; it must not press the button as well.
			event.preventDefault();
			choose(active);
		} else if (isNavigationKey(event.key)) {
			event.preventDefault();
			move(moveIndex(event.key, active, enabled));
		} else if (isTypingKey(event)) {
			move(
				typeahead(
					buffer.add(event.key),
					entries.map((entry) => entry.option.label),
					enabled,
					active
				)
			);
		}
	}

	// A space only presses a button when it is let go, so the key up is held back as well.
	function onkeyup(event: KeyboardEvent) {
		if (event.key === ' ' && open) event.preventDefault();
	}

	function onWindowPointerdown(event: PointerEvent) {
		if (!open) return;
		const target = event.target as Node;
		if (panel?.contains(target) || ref?.contains(target)) return;
		hide();
	}

	function reposition() {
		if (open && panel && ref) placePopover(ref, panel, { align: 'start', matchWidth: true });
	}

	/** The options under a heading are drawn in a group of their own. */
	const groups = $derived(
		options.map((entry, position) => ({
			heading: 'options' in entry ? entry.label : undefined,
			headingId: `${uid}-group-${position}`,
			items: ('options' in entry ? entry.options : [entry]).map((option) => ({
				option,
				index: entries.findIndex((candidate) => candidate.option === option)
			}))
		}))
	);
</script>

<svelte:window onpointerdown={onWindowPointerdown} onresize={reposition} onscroll={reposition} />

<!--
	@component
	A choice of one value among several, drawn by us instead of by the browser,
	so that the list looks like the rest and works the same on every device. It
	is the select-only combobox of the ARIA patterns: the button keeps the
	focus, the arrow keys, Home, End and typing move through the list, Enter
	or Space chooses, Escape closes. It is sent with its form under its name,
	and, like the controls that need JavaScript, waits until the page is
	interactive. Long lists, such as time zones, are groups of options.
-->
<span class="select" data-inline={inline || undefined}>
	{#if name}
		<input type="hidden" {name} value={selected?.value ?? ''} {disabled} form={rest.form} />
	{/if}
	<button
		{...rest}
		bind:this={ref}
		type="button"
		role="combobox"
		id={id ?? field?.id}
		class={['ui-control', 'trigger', className]}
		data-size={size}
		disabled={disabled || !hydrated.current}
		aria-haspopup="listbox"
		aria-expanded={open}
		aria-controls={listId}
		aria-activedescendant={open && active !== -1 ? optionId(active) : undefined}
		aria-describedby={joinIds(describedby, field?.describedby)}
		aria-invalid={(invalid ?? field?.invalid) ? 'true' : undefined}
		{onclick}
		{onkeydown}
		{onkeyup}
	>
		<span class="current" lang={selected?.lang}>{selected?.label ?? ''}</span>
		<span class="arrow" aria-hidden="true"><Icon name="chevron-down" /></span>
	</button>
	<!-- The list is not focusable: the button keeps the focus and points at the active option. -->
	<div
		bind:this={panel}
		id={listId}
		popover="manual"
		role="listbox"
		tabindex="-1"
		aria-labelledby={id ?? field?.id}
		class="panel"
		data-size={size}
		onmousedown={(event) => event.preventDefault()}
	>
		{#each groups as group (group.headingId)}
			{#if group.heading !== undefined}
				<div role="group" aria-labelledby={group.headingId}>
					<div id={group.headingId} class="heading" role="presentation">{group.heading}</div>
					{@render choices(group.items)}
				</div>
			{:else}
				{@render choices(group.items)}
			{/if}
		{/each}
	</div>
</span>

{#snippet choices(items: { option: SelectOption; index: number }[])}
	{#each items as { option, index } (option.value)}
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_interactive_supports_focus -->
		<div
			id={optionId(index)}
			role="option"
			lang={option.lang}
			aria-selected={index === selectedIndex}
			aria-disabled={option.disabled ? 'true' : undefined}
			class="option"
			data-active={index === active || undefined}
			onclick={() => choose(index)}
			onpointermove={() => {
				if (!option.disabled && active !== index) active = index;
			}}
		>
			<span class="text">{option.label}</span>
			{#if index === selectedIndex}<Icon name="check" class="mark" />{/if}
		</div>
	{/each}
{/snippet}

<style>
	.select {
		position: relative;
		display: block;
		min-width: 0;
	}

	.select[data-inline] {
		display: inline-block;
	}

	.trigger {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		text-align: start;
		cursor: pointer;
	}

	.select[data-inline] .trigger {
		width: auto;
	}

	.trigger:disabled {
		cursor: not-allowed;
	}

	.trigger[aria-expanded='true'] {
		border-color: var(--accent-deep);
	}

	.current {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.arrow {
		display: flex;
		flex-shrink: 0;
		color: var(--ink);
	}

	.trigger:disabled .arrow {
		color: var(--ink-muted);
	}

	.panel {
		position: fixed;
		inset: auto;
		margin: 0;
		min-width: 8rem;
		max-width: calc(100vw - 1rem);
		max-height: 20rem;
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

	.heading {
		padding: 0.5rem 0.75rem 0.25rem;
		color: var(--ink-muted);
		font-size: 0.875rem;
		font-weight: 700;
	}

	.option {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		min-height: 2.75rem;
		padding: 0 0.75rem;
		border-radius: var(--radius-control);
		cursor: pointer;
	}

	.panel[data-size='dense'] .option {
		min-height: 2.5rem;
	}

	.option[data-active] {
		background-color: var(--accent-tint);
		color: var(--accent-text);
	}

	.option[aria-selected='true'] {
		font-weight: 700;
	}

	.option[aria-disabled='true'] {
		color: var(--ink-muted);
		cursor: not-allowed;
	}

	.option :global(.mark) {
		color: var(--accent-text);
	}
</style>
