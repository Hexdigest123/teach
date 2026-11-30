<script lang="ts">
	import type { SafeHtml } from '#lib/safe-html.ts';
	import { m } from '#lib/paraglide/messages.js';
	import Disclosure from '../Disclosure.svelte';
	import RenderedContent from '../RenderedContent.svelte';

	interface Props {
		html: SafeHtml;
		/** The language of the course, when it is not the one of the page. */
		lang?: string;
	}

	let { html, lang }: Props = $props();
</script>

<!--
	@component
	The reference solution, collapsed until the person opens it.
-->
<Disclosure summary={m.study_reference()}>
	<RenderedContent {html} {lang} />
</Disclosure>
