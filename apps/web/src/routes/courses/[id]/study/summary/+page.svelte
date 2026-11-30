<script lang="ts">
	import { pageTitle } from '#lib/brand.ts';
	import SessionSummary from '#lib/components/celebration/SessionSummary.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>{pageTitle(m.summary_page_title({ course: data.summary.course.title }))}</title>
</svelte:head>

{#key data.summary.sessionId}
	<SessionSummary summary={data.summary} />
{/key}
