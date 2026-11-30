<script lang="ts">
	import { pageTitle } from '#lib/brand.ts';
	import { m } from '#lib/paraglide/messages.js';
</script>

<svelte:head>
	<title>{pageTitle(m.today_title())}</title>
</svelte:head>

<h1 class="text-display">{m.today_title()}</h1>
<p class="mt-3 max-w-prose text-ink-muted">{m.today_empty()}</p>
