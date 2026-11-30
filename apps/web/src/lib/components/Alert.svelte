<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import Icon from './Icon.svelte';

	interface Props extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
		tone?: 'info' | 'success' | 'warning' | 'error';
		/** A short line in bold above the message, when the message needs one. */
		title?: string;
		/**
		 * Auto: an error is announced at once (role alert), anything else politely
		 * (role status). Off: no role, for an alert that sits in a region of the
		 * screen that is announced already.
		 */
		live?: 'auto' | 'off';
		children: Snippet;
	}

	let {
		tone = 'info',
		title,
		live = 'auto',
		class: className,
		children,
		...rest
	}: Props = $props();

	const role = $derived(live === 'off' ? undefined : tone === 'error' ? 'alert' : 'status');
</script>

<!--
	@component
	A message about the screen itself, calm and in plain words. It belongs to
	neither layer of the interface: it never uses the colours of a verdict
	(green, red, amber) or of the game, so that a message is not mistaken for a
	result or a reward. The kind is told by its icon, and its colour only
	supports it: information and success take the accent, a warning stays
	neutral and an error takes the rose of the danger button.
-->
<div {role} class={['alert', className]} data-tone={tone} {...rest}>
	<span class="glyph"><Icon name={tone} /></span>
	<div class="body">
		{#if title}
			<p class="title">{title}</p>
		{/if}
		<div class="text">{@render children()}</div>
	</div>
</div>

<style>
	.alert {
		--fill: var(--accent-tint);
		--edge: var(--accent-deep);
		--glyph: var(--accent-text);

		display: flex;
		align-items: flex-start;
		gap: 0.75rem;
		padding: 0.75rem 1rem;
		border: 2px solid var(--edge);
		border-radius: var(--radius-control);
		background-color: var(--fill);
		color: var(--ink);
	}

	.alert[data-tone='warning'] {
		--fill: var(--surface-sunken);
		--edge: var(--line-strong);
		--glyph: var(--ink);
	}

	.alert[data-tone='error'] {
		--fill: var(--danger-tint);
		--edge: var(--danger-deep);
		--glyph: var(--danger-text);
	}

	.glyph {
		display: flex;
		align-items: center;
		/* As high as a line of text, so that the icon sits on the first line. */
		min-height: 1.5rem;
		color: var(--glyph);
	}

	.body {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.title {
		font-weight: 700;
	}
</style>
