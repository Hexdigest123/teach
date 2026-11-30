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
	A surface with a two-pixel border and the chunky lower edge of the controls, so that it
	stands on the page. No blurred shadow: only sheets and menus cast one.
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
		padding: 1.5rem;
		border: 2px solid var(--line);
		border-block-end-width: 4px;
		border-radius: var(--radius-card);
		background-color: var(--surface-raised);
	}

	.card[data-padding='none'] {
		padding: 0;
	}

	.card[data-tone='course'] {
		border-color: var(--course);
		border-block-end-color: var(--course-deep);
	}

	@media (max-width: 40rem) {
		.card:not([data-padding='none']) {
			padding: 1.25rem;
		}
	}
</style>
