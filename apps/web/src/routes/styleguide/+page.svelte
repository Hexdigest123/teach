<script lang="ts">
	import RenderedContent from '#lib/components/RenderedContent.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>{m.styleguide_title()} · teach</title>
</svelte:head>

<h1 class="text-2xl font-semibold">{m.styleguide_title()}</h1>
<p class="mt-3 max-w-prose text-ink-muted">{m.styleguide_intro()}</p>

<section aria-labelledby="content-heading" class="mt-8">
	<h2 id="content-heading" class="text-lg font-semibold">{m.styleguide_content_heading()}</h2>
	<div class="mt-4 max-w-3xl rounded-lg border border-line bg-surface-raised px-6 py-5">
		<RenderedContent html={data.sample} lang={data.language} />
	</div>
</section>
