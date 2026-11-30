<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	interface Props extends HTMLAttributes<HTMLElement> {
		/** Course: the border takes the colour of the course named by an ancestor. */
		tone?: 'neutral' | 'course';
		/** None: the content reaches the border, as a table does. */
		padding?: 'regular' | 'none';
		/** The element: a section or an article when the card is a part of the page with a heading of its own. */
		as?: 'div' | 'section' | 'article' | 'li';
		children: Snippet;
	}

	let {
		tone = 'neutral',
		padding = 'regular',
		as = 'div',
		class: className,
		children,
		...rest
	}: Props = $props();
</script>

<!--
	@component
	A flat surface with a two-pixel border and no shadow.
-->
<svelte:element
	this={as}
	class={['card', className]}
	data-tone={tone}
	data-padding={padding}
	{...rest}
>
	{@render children()}
</svelte:element>

<style>
	.card {
		padding: 1.25rem;
		border: 2px solid var(--line);
		border-radius: var(--radius-card);
		background-color: var(--surface-raised);
	}

	.card[data-padding='none'] {
		padding: 0;
	}

	.card[data-tone='course'] {
		border-color: var(--course);
	}
</style>
