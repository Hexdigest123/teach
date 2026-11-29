<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
</script>

<svelte:head>
	<title>{m.today_title()} · teach</title>
</svelte:head>

<h1 class="text-2xl font-semibold">{m.today_title()}</h1>
<p class="mt-3 max-w-prose text-ink-muted">{m.today_empty()}</p>
