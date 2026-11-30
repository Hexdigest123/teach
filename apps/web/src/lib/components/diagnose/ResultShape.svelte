<script lang="ts">
	interface Props {
		kind: 'known' | 'notKnown' | 'untested';
		/** What the shape says, for assistive technology. */
		label: string;
	}

	let { kind, label }: Props = $props();
</script>

<!--
	@component
	The node of a skill in the result of the placement. Known is the outline with a half-filled
	disc, the shape of a provisional skill everywhere; not known is a solid outline with a bar;
	not tested is the dashed empty outline of an unseen skill.
-->
<svg viewBox="0 0 48 48" role="img" aria-label={label} focusable="false">
	{#if kind === 'known'}
		<circle cx="24" cy="24" r="19" fill="none" stroke="currentColor" stroke-width="3" />
		<path d="M24 11 A13 13 0 0 1 24 37 Z" fill="currentColor" />
	{:else if kind === 'notKnown'}
		<circle cx="24" cy="24" r="19" fill="none" stroke="currentColor" stroke-width="3" />
		<path d="M15 24 H33" stroke="currentColor" stroke-width="4" stroke-linecap="round" />
	{:else}
		<circle
			cx="24"
			cy="24"
			r="19"
			fill="none"
			stroke="currentColor"
			stroke-width="3"
			stroke-dasharray="5 5"
		/>
	{/if}
</svg>

<style>
	svg {
		flex: none;
		width: 2rem;
		height: 2rem;
		color: var(--ink);
	}
</style>
