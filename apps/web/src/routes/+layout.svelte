<script lang="ts">
	import '@fontsource-variable/roboto/wght.css';
	import '@fontsource-variable/roboto/wght-italic.css';
	import '@fontsource-variable/roboto-mono/wght.css';
	import { page } from '$app/state';
	import favicon from '#lib/assets/favicon.svg';
	import AppHeader from '#lib/components/AppHeader.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import './layout.css';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	// During a check nothing but the task is on screen: the session player brings its own header and main.
	const session = $derived(page.route.id === '/courses/[id]/study');
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<a
	href="#main"
	class="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-10 focus:rounded-control focus:bg-surface-raised focus:px-3 focus:py-2 focus:font-bold"
>
	{m.skip_to_content()}
</a>

{#if session}
	{@render children()}
{:else}
	<AppHeader user={data.user} theme={data.theme} />

	<main id="main" tabindex="-1" class="mx-auto max-w-5xl px-4 py-8">
		{@render children()}
	</main>
{/if}
