<script lang="ts">
	import { brandName } from '#lib/brand.ts';

	interface Props {
		/** The mark alone, the name alone, or both side by side. */
		variant?: 'mark' | 'wordmark' | 'lockup';
		/** Sizes are tokens (--logo-size-*): the height of the mark. */
		size?: 'sm' | 'md' | 'lg';
		/** The name of the mark when it stands alone. The product name if left out. */
		label?: string;
	}

	let { variant = 'lockup', size = 'md', label = brandName }: Props = $props();
</script>

<!--
	@component
	The logo, from one place: the mark, the wordmark and the two together, in the
	sizes of the tokens and the colours of the theme, so it works in both themes.

	This is a placeholder until the real logo exists. Replacing it is a change in
	this file (the drawing in the `mark` snippet) and in brand.ts (the name).
-->
{#snippet mark(decorative: boolean)}
	<!-- Three bars that grow, on a chunky tile: the segmented progress bar of the app. -->
	<svg
		class="mark"
		viewBox="0 0 32 32"
		role={decorative ? undefined : 'img'}
		aria-label={decorative ? undefined : label}
		aria-hidden={decorative ? 'true' : undefined}
		focusable="false"
	>
		<rect class="edge" x="1" y="4" width="30" height="27" rx="10" />
		<rect class="tile" x="2" y="2" width="28" height="25" rx="9" />
		<rect class="bar" x="8" y="15" width="4" height="7" rx="2" />
		<rect class="bar" x="14" y="11" width="4" height="11" rx="2" />
		<rect class="bar" x="20" y="7" width="4" height="15" rx="2" />
	</svg>
{/snippet}

<span class="logo" data-variant={variant} data-size={size}>
	{#if variant === 'mark'}
		{@render mark(false)}
	{:else if variant === 'wordmark'}
		<span class="word">{brandName}</span>
	{:else}
		{@render mark(true)}
		<span class="word">{brandName}</span>
	{/if}
</span>

<style>
	.logo {
		--logo-size: var(--logo-size-md);
		display: inline-flex;
		align-items: center;
		gap: calc(var(--logo-size) * 0.3);
		line-height: 1;
	}

	.logo[data-size='sm'] {
		--logo-size: var(--logo-size-sm);
	}

	.logo[data-size='lg'] {
		--logo-size: var(--logo-size-lg);
	}

	.mark {
		flex-shrink: 0;
		width: var(--logo-size);
		height: var(--logo-size);
	}

	.edge {
		fill: var(--accent-deep);
	}

	.tile {
		fill: var(--accent);
		stroke: var(--accent-deep);
		stroke-width: 2px;
	}

	.bar {
		fill: var(--accent-ink);
	}

	.word {
		color: var(--accent-text);
		font-size: calc(var(--logo-size) * 0.9);
		font-weight: 900;
		letter-spacing: -0.02em;
	}
</style>
