<script lang="ts">
	import { pageTitle } from '#lib/brand.ts';
	import IntroducePlayer from '#lib/components/diagnose/IntroducePlayer.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const title = $derived(
		data.state === 'choose'
			? m.introduce_choose_title()
			: m.introduce_page_title({ skill: data.skill.name })
	);
</script>

<svelte:head>
	<title>{pageTitle(title)}</title>
</svelte:head>

<IntroducePlayer {data} />
