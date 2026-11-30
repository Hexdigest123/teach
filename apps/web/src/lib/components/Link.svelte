<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAnchorAttributes } from 'svelte/elements';
	import Icon from './Icon.svelte';

	interface Props extends Omit<HTMLAnchorAttributes, 'href'> {
		/** An internal path already passed through resolve(), or an external address. */
		href: string;
		/**
		 * Inline: a link in running text. Standalone: a link on a line of its
		 * own, with a target of 32 px. Quiet: a link that is part of a bar, such
		 * as the header, without an underline.
		 */
		variant?: 'inline' | 'standalone' | 'quiet';
		/**
		 * Regular has a target of 44 px, for screens of a member that are used on a phone. Dense
		 * has 32 px, for review and admin screens. It does not change a link in running text.
		 */
		size?: 'regular' | 'dense';
		/** Leads away from the app: opens in a new tab and says so. */
		external?: boolean;
		/** What assistive technology hears after the text of an external link, such as "opens in a new tab". */
		externalLabel?: string;
		children: Snippet;
	}

	let {
		href,
		variant = 'standalone',
		size = 'dense',
		external = false,
		externalLabel,
		class: className,
		children,
		...rest
	}: Props = $props();
</script>

<!--
	@component
	The one style of a link. The caller resolves an internal path with
	resolve() from $app/paths, so that the base path is respected; an external
	link opens in a new tab, carries an icon and says so in words.
-->
<!-- eslint-disable svelte/no-navigation-without-resolve -- the caller resolves; an external address is not resolved at all -->
<a
	{href}
	class={['link', className]}
	data-variant={variant}
	data-size={size}
	target={external ? '_blank' : undefined}
	rel={external ? 'noopener noreferrer' : undefined}
	{...rest}
>
	{@render children()}
	{#if external}
		<Icon name="external" size="sm" />
		{#if externalLabel}<span class="sr-only">{externalLabel}</span>{/if}
	{/if}
</a>

<!-- eslint-enable svelte/no-navigation-without-resolve -->

<style>
	.link {
		color: var(--accent-text);
		font-weight: 700;
		text-decoration: underline;
		text-underline-offset: 0.2em;
	}

	.link[data-variant='inline'] {
		font-weight: inherit;
	}

	.link[data-variant='standalone'] {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		min-height: 2rem;
	}

	.link[data-variant='quiet'] {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		min-height: 2rem;
		padding-inline: 0.75rem;
		border-radius: var(--radius-control);
		font-size: var(--text-caption);
		text-decoration: none;
	}

	.link[data-variant='quiet']:hover {
		background-color: var(--accent-tint);
	}

	.link[data-size='regular']:is([data-variant='standalone'], [data-variant='quiet']) {
		min-height: 2.75rem;
	}

	.link[data-variant='inline'] :global(.ui-icon) {
		display: inline;
		vertical-align: -0.15em;
		margin-inline-start: 0.125rem;
	}
</style>
