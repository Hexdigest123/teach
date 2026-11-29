<script lang="ts">
	import '@fontsource-variable/roboto/wght.css';
	import '@fontsource-variable/roboto/wght-italic.css';
	import '@fontsource-variable/roboto-mono/wght.css';
	import { resolve } from '$app/paths';
	import favicon from '#lib/assets/favicon.svg';
	import LanguageSwitch from '#lib/components/LanguageSwitch.svelte';
	import ThemeSwitch from '#lib/components/ThemeSwitch.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import './layout.css';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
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

<header class="border-b-2 border-line bg-surface-raised">
	<div class="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
		<a href={resolve('/')} class="text-2xl font-black tracking-tight text-accent-text">teach</a>
		<div class="flex items-center gap-2">
			<LanguageSwitch />
			<ThemeSwitch theme={data.theme} />
		</div>
	</div>
</header>

<main id="main" tabindex="-1" class="mx-auto max-w-5xl px-4 py-8">
	{@render children()}
</main>
