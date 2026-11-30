<script lang="ts">
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import Card from '#lib/components/Card.svelte';
	import Skeleton from '#lib/components/Skeleton.svelte';
	import SubNav from '#lib/components/SubNav.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	const sections = [
		{ route: '/admin/invitations', label: () => m.admin_nav_invitations() },
		{ route: '/admin/audit', label: () => m.admin_nav_audit() }
	] as const;

	const items = $derived(
		sections.map((section) => ({
			href: resolve(section.route),
			label: section.label(),
			current: page.route.id === section.route
		}))
	);

	// While another page of this area loads, its place shows the outline of a page.
	const loading = $derived(navigating.to?.route.id?.startsWith('/admin') ?? false);
</script>

<SubNav label={m.admin_nav_label()} {items} size="dense" />

<div class="mt-6" aria-busy={loading}>
	{#if loading}
		<div role="status">
			<span class="sr-only">{m.admin_loading()}</span>
			<Skeleton variant="block" width="12rem" height="2.5rem" />
			<div class="mt-6">
				<Card>
					<div class="grid gap-3">
						{#each [0, 1, 2, 3, 4] as row (row)}
							<Skeleton variant="block" />
						{/each}
					</div>
				</Card>
			</div>
		</div>
	{:else}
		{@render children()}
	{/if}
</div>
