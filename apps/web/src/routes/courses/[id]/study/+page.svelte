<script lang="ts">
	import { pageTitle } from '#lib/brand.ts';
	import { m } from '#lib/paraglide/messages.js';
	import Player from '#lib/components/session/Player.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>
		{pageTitle(
			data.state === 'session' && data.mode === 'practice'
				? m.practice_page_title({ course: data.course.title })
				: m.study_page_title({ course: data.course.title })
		)}
	</title>
</svelte:head>

<Player {data} />
