<script lang="ts">
	import GameGlyph from './GameGlyph.svelte';

	interface Props {
		/** The number of XP. */
		value: number;
		/** What the number counts, read by assistive technology: "XP this week". */
		label: string;
		/** Md: the chip, in a header or a line. Lg: the bolt in a disc over a large number, for a counter tile. */
		size?: 'md' | 'lg';
		class?: string;
	}

	let { value, label, size = 'md', class: className }: Props = $props();
</script>

<!--
	@component
	The XP chip: a bolt and a number. The celebration layer finds it by data-xp-counter to let a
	chip fly to it. It does not animate by itself.
-->
<span class={['xp', className]} data-size={size} data-xp-counter>
	<span class="bolt"><GameGlyph name="bolt" tone="xp" /></span>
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

	.bolt {
		display: inline-flex;
	}

	.xp[data-size='lg'] {
		flex-direction: column;
		gap: 0.5rem;
		padding: 0;
		border: 0;
		background: none;
	}

	.xp[data-size='lg'] .bolt {
		display: grid;
		place-items: center;
		width: 4rem;
		height: 4rem;
		border-radius: 50%;
		background-color: var(--xp-tint);
	}

	.xp[data-size='lg'] .bolt :global(svg) {
		width: 2.25rem;
		height: 2.25rem;
	}

	.xp[data-size='lg'] .value {
		font-size: var(--text-counter);
		font-weight: 900;
		line-height: 1.1;
	}
</style>
