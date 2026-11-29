<script lang="ts">
	import 'katex/dist/katex.min.css';
	import type { SafeHtml } from '#lib/safe-html.ts';

	interface Props {
		/** Output of renderMarkdown on the server. */
		html: SafeHtml;
		/** Language of the content, when it differs from the language of the page. */
		lang?: string;
	}

	let { html, lang }: Props = $props();
</script>

<!--
	@component
	The one place where tasks, solutions, explanations and source excerpts become
	markup. It takes only what the sanitising renderer on the server produced.
-->
<div class="rendered-content prose max-w-none" {lang}>
	<!-- eslint-disable-next-line svelte/no-at-html-tags -- SafeHtml comes only from renderMarkdown, which sanitises -->
	{@html html}
</div>

<style>
	/* Task text: the same face as the interface, a little larger, with room between lines. */
	.rendered-content {
		font-size: var(--text-task);
		line-height: var(--text-task--line-height);

		/* The typography plugin brings its own greys; the theme tokens replace them. */
		--tw-prose-body: var(--ink);
		--tw-prose-headings: var(--ink);
		--tw-prose-lead: var(--ink-muted);
		--tw-prose-links: var(--accent-text);
		--tw-prose-bold: var(--ink);
		--tw-prose-counters: var(--ink-muted);
		--tw-prose-bullets: var(--ink-muted);
		--tw-prose-hr: var(--line);
		--tw-prose-quotes: var(--ink);
		--tw-prose-quote-borders: var(--line-strong);
		--tw-prose-captions: var(--ink-muted);
		--tw-prose-kbd: var(--ink);
		--tw-prose-code: var(--ink);
		--tw-prose-pre-code: var(--ink);
		--tw-prose-pre-bg: var(--surface-sunken);
		--tw-prose-th-borders: var(--line-strong);
		--tw-prose-td-borders: var(--line);
	}

	/* KaTeX keeps its own fonts. At this size they sit evenly in Roboto. */
	.rendered-content :global(.katex) {
		font-size: 1.1em;
	}

	.rendered-content :global(code),
	.rendered-content :global(pre) {
		font-family: var(--font-mono);
	}

	.rendered-content :global(pre) {
		border-radius: var(--radius-control);
	}

	/* The plugin decorates inline code with backticks and quotations with quote marks and italics. */
	.rendered-content :global(:not(pre) > code)::before,
	.rendered-content :global(:not(pre) > code)::after,
	.rendered-content :global(blockquote p)::before,
	.rendered-content :global(blockquote p)::after {
		content: none;
	}

	.rendered-content :global(blockquote) {
		font-style: normal;
		font-weight: inherit;
	}

	/* A long formula scrolls inside its own line instead of widening the page. */
	.rendered-content :global(.katex-display) {
		overflow-x: auto;
		overflow-y: hidden;
		padding-block: 0.25em;
	}

	.rendered-content :global(table) {
		display: block;
		overflow-x: auto;
	}
</style>
