<script lang="ts">
	import Link from './Link.svelte';

	interface Props {
		/** What is paged, for assistive technology: it names the navigation. */
		label: string;
		labels: { first: string; previous: string; next: string; last?: string };
		/** The address of each page. A page that does not exist has none, and its link is not drawn. */
		first?: string | null;
		previous?: string | null;
		next?: string | null;
		last?: string | null;
		/** Where the reader is, such as "26 to 50 of 134". Shown with the links, and alone when there is one page. */
		summary?: string;
		class?: string;
	}

	let { label, labels, first, previous, next, last, summary, class: className }: Props = $props();
</script>

<!--
	@component
	Links to the first, the previous and the next page of a list that is read in
	pages, as the audit log is. They are plain links, so they work without
	JavaScript and the address of a page can be shared.
-->
{#if first || previous || next || last || summary}
	<nav aria-label={label} class={['pagination', className]}>
		{#if summary}
			<p class="summary">{summary}</p>
		{/if}
		{#if first}
			<Link href={first}>{labels.first}</Link>
		{/if}
		{#if previous}
			<Link href={previous} rel="prev">{labels.previous}</Link>
		{/if}
		{#if next}
			<Link href={next} rel="next">{labels.next}</Link>
		{/if}
		{#if last}
			<Link href={last}>{labels.last}</Link>
		{/if}
	</nav>
{/if}

<style>
	.pagination {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 1rem;
	}

	/* A link of the pages is a target a thumb can find. */
	.pagination :global(a) {
		display: inline-flex;
		align-items: center;
		min-height: 2.75rem;
	}

	.summary {
		margin-inline-end: auto;
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}
</style>
