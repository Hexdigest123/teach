<script lang="ts">
	import GameGlyph from './GameGlyph.svelte';

	interface Props {
		/** The number of XP. */
		value: number;
		/** What the number counts, read by assistive technology: "XP this week". */
		label: string;
		class?: string;
	}

	let { value, label, class: className }: Props = $props();
</script>

<!--
	@component
	The XP chip: a bolt and a number. The celebration layer finds it by data-xp-counter to let a
	chip fly to it. It does not animate by itself.
-->
<span class={['xp', className]} data-xp-counter>
	<GameGlyph name="bolt" tone="xp" />
	<span class="value">{value}</span>
	<span class="sr-only">{label}</span>
</span>

<style>
	.xp {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		border: 2px solid var(--xp-deep);
		border-radius: 999px;
		background: var(--xp-tint);
		color: var(--xp-text);
		padding: 0.125rem 0.75rem 0.125rem 0.5rem;
		font-weight: 800;
		font-variant-numeric: tabular-nums;
	}
</style>
