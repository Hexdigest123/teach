<script lang="ts">
	import { pageTitle } from '#lib/brand.ts';
	import DiagnosePlayer from '#lib/components/diagnose/DiagnosePlayer.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>{pageTitle(m.diagnose_page_title({ course: data.course.title }))}</title>
</svelte:head>

<DiagnosePlayer {data} />
