<script lang="ts">
	import Link from './Link.svelte';

	interface Props {
		/** What is paged, for assistive technology: it names the navigation. */
		label: string;
		labels: { first: string; previous: string; next: string };
		/** The address of each page. A page that does not exist has none, and its link is not drawn. */
		first?: string | null;
		previous?: string | null;
		next?: string | null;
		class?: string;
	}

	let { label, labels, first, previous, next, class: className }: Props = $props();
</script>

<!--
	@component
	Links to the first, the previous and the next page of a list that is read in
	pages, as the audit log is. They are plain links, so they work without
	JavaScript and the address of a page can be shared.
-->
{#if first || previous || next}
	<nav aria-label={label} class={['pagination', className]}>
		{#if first}
			<Link href={first}>{labels.first}</Link>
		{/if}
		{#if previous}
			<Link href={previous} rel="prev">{labels.previous}</Link>
		{/if}
		{#if next}
			<Link href={next} rel="next">{labels.next}</Link>
		{/if}
	</nav>
{/if}

<style>
	.pagination {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 1rem;
	}
</style>
