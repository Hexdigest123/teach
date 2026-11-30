<script lang="ts">
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import Card from '#lib/components/Card.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	const sections = [
		{ route: '/settings/profile', label: () => m.settings_nav_profile() },
		{ route: '/settings/passkeys', label: () => m.settings_nav_passkeys() },
		{ route: '/settings/sessions', label: () => m.settings_nav_sessions() }
	] as const;

	// While another page of this area loads, its place shows the outline of a page.
	const loading = $derived(navigating.to?.route.id?.startsWith('/settings') ?? false);
</script>

<h1 class="text-display">{m.settings_title()}</h1>
<nav
	aria-label={m.settings_nav_label()}
	class="mt-4 flex flex-wrap gap-2 border-b-2 border-line pb-3"
>
	{#each sections as section (section.route)}
		<a
			href={resolve(section.route)}
			aria-current={page.route.id === section.route ? 'page' : undefined}
			class="inline-flex min-h-11 items-center rounded-control border-2 border-transparent px-4 font-bold text-ink hover:bg-surface-sunken aria-[current=page]:border-accent-deep aria-[current=page]:bg-accent-tint aria-[current=page]:text-accent-text"
		>
			{section.label()}
		</a>
	{/each}
</nav>

<div class="mt-6" aria-busy={loading}>
	{#if loading}
		<div role="status">
			<span class="sr-only">{m.settings_loading()}</span>
			<div class="h-10 w-48 animate-pulse rounded-control bg-surface-sunken"></div>
			<div class="mt-6">
				<Card>
					<div class="grid gap-3" aria-hidden="true">
						{#each [0, 1, 2, 3] as row (row)}
							<div class="h-11 animate-pulse rounded-control bg-surface-sunken"></div>
						{/each}
					</div>
				</Card>
			</div>
		</div>
	{:else}
		{@render children()}
	{/if}
</div>
