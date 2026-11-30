<script lang="ts">
	import Card from './Card.svelte';
	import Skeleton from './Skeleton.svelte';

	interface Props {
		/** Says that the page is loading, once, to assistive technology. */
		label: string;
		/** How many rows the card holds. */
		rows?: number;
		/** The height of a row, as a CSS length. */
		rowHeight?: string;
	}

	let { label, rows = 5, rowHeight = '2rem' }: Props = $props();

	const lines = $derived(Array.from({ length: rows }, (_, index) => index));
</script>

<!--
	@component
	The outline of a page while another page of the same area loads: a title
	and a card of rows in its place (09, "Loading: a layout skeleton, never a
	blank page or a spinner in the middle").
-->
<div role="status">
	<span class="sr-only">{label}</span>
	<Skeleton variant="block" width="12rem" height="2.5rem" />
	<div class="mt-6">
		<Card>
			<div class="grid gap-3">
				{#each lines as line (line)}
					<Skeleton variant="block" height={rowHeight} />
				{/each}
			</div>
		</Card>
	</div>
</div>
