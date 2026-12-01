<script lang="ts">
	import '@fontsource-variable/roboto/wght.css';
	import '@fontsource-variable/roboto/wght-italic.css';
	import '@fontsource-variable/roboto-mono/wght.css';
	import { page } from '$app/state';
	import favicon from '#lib/assets/favicon.svg';
	import AppHeader from '#lib/components/AppHeader.svelte';
	import { isSessionScreen } from '#lib/courses/session-route.ts';
	import { provideGameSetting } from '#lib/game-elements.ts';
	import { m } from '#lib/paraglide/messages.js';
	import './layout.css';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	// During a check nothing but the task is on screen: the session player brings its own header and main.
	// The placement and the introductions are session screens too.
	const session = $derived(isSessionScreen(page.route.id, page.data));

	// The mascot, the game components and the sound switch follow the setting of the person.
	provideGameSetting(() => data.game);

	// The page behind the content: review, admin and settings sit on a neutral surface, a page of a
	// course on the colour the person gave the course, every other page on the accent.
	const neutral = $derived(
		/^\/(admin|settings|transparency|styleguide)(\/|$)/.test(page.route.id ?? '') ||
			/^\/courses\/\[id\]\/(review|author|sources|processing)(\/|$)/.test(page.route.id ?? '')
	);
	const courseAccent = $derived((page.data as { courseAccent?: string }).courseAccent);
	// The pages of a course, the dashboard and managing it, use the width of the screen.
	const wide = $derived(/^\/courses\/\[id\](\/|$)/.test(page.route.id ?? ''));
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
	<!-- The player has its own main; the setting reaches it through this wrapper. -->
	<div class="contents" data-game={data.game.mode}>
		{@render children()}
	</div>
{:else}
	<div
		class="shell"
		data-surface={neutral ? 'neutral' : undefined}
		data-course={neutral ? undefined : courseAccent}
	>
		<AppHeader user={data.user} theme={data.theme} />

		<main
			id="main"
			tabindex="-1"
			class={[
				'mx-auto px-4 pt-8 pb-16 sm:pt-10',
				wide ? 'max-w-[120rem] sm:px-6 xl:px-10' : 'max-w-6xl'
			]}
			data-game={data.game.mode}
		>
			{@render children()}
		</main>
	</div>
{/if}
