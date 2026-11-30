<script lang="ts">
	import { pageTitle } from '#lib/brand.ts';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { m } from '#lib/paraglide/messages.js';
</script>

<svelte:head>
	<title>{pageTitle(m.today_title())}</title>
</svelte:head>

<PageHeader title={m.today_title()} />
<EmptyState class="mt-6" icon="today" title={m.today_empty()} />
