<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	interface Props extends HTMLAttributes<HTMLDivElement> {
		/** Course: the border takes the colour of the course named by an ancestor. */
		tone?: 'neutral' | 'course';
		children: Snippet;
	}

	let { tone = 'neutral', children, ...rest }: Props = $props();
</script>

<!--
	@component
	A flat surface with a two-pixel border and no shadow.
-->
<div class="card" data-tone={tone} {...rest}>
	{@render children()}
</div>

<style>
	.card {
		padding: 1.25rem;
		border: 2px solid var(--line);
		border-radius: var(--radius-card);
		background-color: var(--surface-raised);
	}

	.card[data-tone='course'] {
		border-color: var(--course);
	}
</style>
