<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLDetailsAttributes } from 'svelte/elements';
	import Icon from './Icon.svelte';

	interface Props extends HTMLDetailsAttributes {
		/** The line that opens and closes it. */
		summary: string;
		open?: boolean;
		children: Snippet;
	}

	let { summary, open = $bindable(false), class: className, children, ...rest }: Props = $props();
</script>

<!--
	@component
	Something that is there for whoever wants it and hidden from whoever does
	not, such as the technical details of an error. A native disclosure: it
	opens with Enter or Space and tells assistive technology whether it is open.
-->
<details class={['disclosure', className]} bind:open {...rest}>
	<summary class="summary">
		<span>{summary}</span>
		<span class="chevron" aria-hidden="true"><Icon name="chevron-down" size="sm" /></span>
	</summary>
	<div class="content">{@render children()}</div>
</details>

<style>
	.summary {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		min-height: 2rem;
		font-size: var(--text-caption);
		font-weight: 500;
		cursor: pointer;
	}

	.chevron {
		display: flex;
		transition: transform var(--motion-duration-press) var(--motion-ease-out);
	}

	.disclosure[open] .chevron {
		transform: rotate(180deg);
	}

	.content {
		margin-block-start: 0.5rem;
	}
</style>
