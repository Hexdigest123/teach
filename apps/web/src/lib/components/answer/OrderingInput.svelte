<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import Button from '../Button.svelte';
	import RenderedContent from '../RenderedContent.svelte';
	import AnswerGroup from './AnswerGroup.svelte';
	import type { OrderingItem, OrderingValue } from './types.ts';

	interface Props {
		legend: string;
		items: OrderingItem[];
		/** The ids in the order the person chose. Empty is the order the items come in. */
		value?: OrderingValue;
		onchange?: (value: OrderingValue) => void;
		hint?: string;
		error?: string | null;
		legendHidden?: boolean;
		disabled?: boolean;
		readonly?: boolean;
		class?: string;
	}

	let {
		legend,
		items,
		value = $bindable([]),
		onchange,
		hint,
		error,
		legendHidden = false,
		disabled = false,
		readonly = false,
		class: className
	}: Props = $props();

	const byId = $derived(new Map(items.map((item) => [item.id, item])));
	/** The items in the order shown: the ones in the value first, then any that it does not name. */
	const order = $derived.by(() => {
		const known = value.filter((id) => byId.has(id));
		const rest = items.map((item) => item.id).filter((id) => !known.includes(id));
		return [...known, ...rest];
	});

	let announcement = $state('');
	let dragging: string | null = $state(null);
	let over: string | null = $state(null);
	let list: HTMLOListElement | undefined = $state();

	const locked = $derived(disabled || readonly);

	function place(id: string, to: number) {
		const from = order.indexOf(id);
		const target = Math.max(0, Math.min(order.length - 1, to));
		if (locked || from < 0 || from === target) return;
		const next = order.filter((other) => other !== id);
		next.splice(target, 0, id);
		value = next;
		onchange?.(next);
		announcement = m.answer_ordering_moved({
			item: byId.get(id)?.label ?? '',
			position: target + 1,
			total: next.length
		});
	}

	/** Moving an item re-renders the list: the focus follows the item. */
	async function move(id: string, to: number, control: 'up' | 'down') {
		place(id, to);
		await Promise.resolve();
		await new Promise((resolve) => requestAnimationFrame(resolve));
		const row = list?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
		const buttons = row?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
		const wanted = row?.querySelector<HTMLButtonElement>(
			`button[data-move="${control}"]:not(:disabled)`
		);
		(wanted ?? buttons?.[0])?.focus();
	}

	function key(event: KeyboardEvent, id: string) {
		if (!event.altKey) return;
		const index = order.indexOf(id);
		if (event.key === 'ArrowUp') {
			event.preventDefault();
			void move(id, index - 1, 'up');
		} else if (event.key === 'ArrowDown') {
			event.preventDefault();
			void move(id, index + 1, 'down');
		}
	}
</script>

<!--
	@component
	Items to put in order. Every item has two buttons that move it up and down,
	which work with the keyboard, with a screen reader and on a phone; Alt with
	the arrow keys does the same from a button. With a mouse or a finger an item
	can also be dragged to its place. The new position is announced.
-->
<AnswerGroup {legend} {hint} {error} {legendHidden} {disabled} class={className}>
	<ol class="list" bind:this={list}>
		{#each order as id, index (id)}
			{@const item = byId.get(id)!}
			<!-- Dragging is for a pointer; the buttons are the way for the keyboard, and Alt with the arrows is a shortcut on them. -->
			<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
			<li
				class="row"
				data-id={id}
				data-dragging={dragging === id || undefined}
				data-over={(over === id && dragging !== id) || undefined}
				draggable={!locked}
				ondragstart={(event) => {
					dragging = id;
					event.dataTransfer?.setData('text/plain', id);
					if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
				}}
				ondragover={(event) => {
					if (dragging === null) return;
					event.preventDefault();
					over = id;
				}}
				ondrop={(event) => {
					event.preventDefault();
					if (dragging !== null) place(dragging, index);
					dragging = over = null;
				}}
				ondragend={() => (dragging = over = null)}
				onkeydown={(event) => key(event, id)}
			>
				<span class="position" aria-hidden="true">{index + 1}</span>
				<span class="label">
					{#if item.html}<RenderedContent html={item.html} />{:else}{item.label}{/if}
				</span>
				<span class="controls">
					<Button
						variant="quiet"
						icon="chevron-up"
						data-move="up"
						aria-label={m.answer_ordering_up({ item: item.label })}
						disabled={locked || index === 0}
						onclick={() => move(id, index - 1, 'up')}
					/>
					<Button
						variant="quiet"
						icon="chevron-down"
						data-move="down"
						aria-label={m.answer_ordering_down({ item: item.label })}
						disabled={locked || index === order.length - 1}
						onclick={() => move(id, index + 1, 'down')}
					/>
				</span>
			</li>
		{/each}
	</ol>
	<p class="sr-only" role="status" aria-live="polite">{announcement}</p>
</AnswerGroup>

<style>
	.list {
		display: grid;
		gap: 0.5rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		min-height: 3.5rem;
		padding: 0.25rem 0.5rem 0.25rem 0.875rem;
		border: 2px solid var(--line-strong);
		border-radius: var(--radius-control);
		background-color: var(--surface-raised);
	}

	.row[draggable='true'] {
		cursor: grab;
	}

	.row[data-dragging] {
		opacity: 0.5;
	}

	.row[data-over] {
		border-color: var(--accent-deep);
		background-color: var(--accent-tint);
	}

	.position {
		display: grid;
		flex: none;
		place-items: center;
		width: 1.75rem;
		height: 1.75rem;
		border-radius: 9999px;
		background-color: var(--surface-sunken);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		font-weight: 700;
	}

	.label {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.controls {
		display: flex;
		flex: none;
		gap: 0.25rem;
	}
</style>
