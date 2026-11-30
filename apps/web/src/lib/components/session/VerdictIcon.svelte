<script lang="ts">
	interface Props {
		/** The outcome or the source of a verdict. Verdict shapes are drawn here and not in the icon registry, so that a reward never looks like one. */
		name: 'correct' | 'incorrect' | 'partial' | 'inconclusive' | 'cas' | 'key' | 'tests';
		size?: number;
	}

	let { name, size = 24 }: Props = $props();
</script>

<!--
	@component
	The shapes of verdicts and of their sources, two-pixel rounded strokes. Decoration: the word next to it says the same.
-->
<svg
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width="2.5"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
	focusable="false"
>
	{#if name === 'correct'}
		<path d="M5 12.5l4.5 4.5L19 7.5" />
	{:else if name === 'incorrect'}
		<path d="M6 6l12 12M18 6L6 18" />
	{:else if name === 'partial'}
		<path d="M5 12.5l4 4L14 9" />
		<path d="M17 15v.01M17 18.5v.01" />
	{:else if name === 'inconclusive'}
		<path d="M9.2 9a3 3 0 1 1 4.3 2.7c-1 .5-1.5 1.1-1.5 2.3" />
		<path d="M12 18v.01" />
	{:else if name === 'cas'}
		<path d="M17 6H7l5 6-5 6h10" />
	{:else if name === 'key'}
		<rect x="4" y="9" width="16" height="9" rx="2.5" />
		<path d="M8 9V7a4 4 0 0 1 8 0v2" />
	{:else}
		<path d="M9 7L4 12l5 5M15 7l5 5-5 5" />
	{/if}
</svg>
