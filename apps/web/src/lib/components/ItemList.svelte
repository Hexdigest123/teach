<script lang="ts" generics="Item">
	import type { Snippet } from 'svelte';

	interface Props {
		/** What the list holds, for assistive technology: it names the list. */
		label: string;
		items: Item[];
		itemKey: (item: Item) => string;
		/** What is known about one item: a name, a few facts. */
		details: Snippet<[Item]>;
		/** What can be done with it: buttons or a form. They stand at the end, and below the details on a phone. */
		actions?: Snippet<[Item]>;
		class?: string;
	}

	let { label, items, itemKey, details, actions, class: className }: Props = $props();
</script>

<!--
	@component
	A list of things that belong to the person, one card each, such as their
	passkeys or their sessions: facts on one side and the actions on the other.
	It is a real list, so that assistive technology says how many there are.
	Things that are compared by their columns belong in a Table instead.
-->
<ul aria-label={label} class={['list', className]}>
	{#each items as item (itemKey(item))}
		<li class="item">
			<div class="details">{@render details(item)}</div>
			{#if actions}
				<div class="actions">{@render actions(item)}</div>
			{/if}
		</li>
	{/each}
</ul>

<style>
	.list {
		display: grid;
		gap: 0.75rem;
	}

	.item {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem 1rem;
		padding: 1rem;
		border: 2px solid var(--line);
		border-radius: var(--radius-card);
	}

	.details {
		display: grid;
		gap: 0.375rem;
		min-width: 0;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
	}
</style>
