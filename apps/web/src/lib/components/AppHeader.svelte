<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Avatar from '#lib/components/Avatar.svelte';
	import Button from '#lib/components/Button.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import LanguageSwitch from '#lib/components/LanguageSwitch.svelte';
	import Logo from '#lib/components/Logo.svelte';
	import Menu from '#lib/components/Menu.svelte';
	import MenuItem from '#lib/components/MenuItem.svelte';
	import ThemeSwitch from '#lib/components/ThemeSwitch.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { SessionUser } from '#lib/server/auth/types.ts';
	import type { Theme } from '#lib/theme.ts';

	interface Props {
		/** The signed-in person, or null: then only the switches are shown. */
		user: Pick<SessionUser, 'name' | 'email' | 'role'> | null;
		theme: Theme;
	}

	let { user, theme }: Props = $props();

	const who = $derived(user === null ? '' : user.name === '' ? user.email : user.name);

	// The places a signed-in person goes to most, until the rail and the bottom bar take them.
	const places = $derived([
		{
			href: resolve('/'),
			label: m.today_title(),
			icon: 'today' as const,
			current: page.route.id === '/'
		},
		{
			href: resolve('/courses'),
			label: m.courses_title(),
			icon: 'course' as const,
			current: page.route.id?.startsWith('/courses') ?? false
		}
	]);
</script>

<!--
	@component
	The top of every page: the logo, the language and colour scheme menus and,
	for someone who is signed in, the account menu with the picture and name
	of the person, their profile, their settings, for admins the admin area,
	and the way out. This is a stopgap that stands until the navigation of the
	app (bottom bar and left rail) replaces it, so it is kept in one place.
-->
<header class="app-header">
	<div class="mx-auto flex max-w-[120rem] items-center gap-1 px-4 py-2 sm:gap-2 sm:px-6 xl:px-10">
		<a href={resolve('/')} class="logo-link rounded-control">
			<Logo size="sm" />
		</a>
		{#if user !== null}
			<nav aria-label={m.shell_places()} class="places">
				{#each places as place (place.href)}
					<a href={place.href} class="place" aria-current={place.current ? 'page' : undefined}>
						<Icon name={place.icon} />
						<span class="place-label">{place.label}</span>
					</a>
				{/each}
			</nav>
		{/if}
		<span class="mr-auto"></span>
		<LanguageSwitch signedIn={user !== null} />
		<ThemeSwitch {theme} />
		{#if user !== null}
			<nav aria-label={m.shell_account()}>
				<Menu label={m.shell_account()} value={who} align="end">
					{#snippet trigger()}
						<Avatar name={user.name} email={user.email} size="sm" />
						<span class="hidden max-w-40 truncate lg:inline">{who}</span>
						<Icon name="chevron-down" size="sm" class="hidden lg:inline" />
					{/snippet}
					<MenuItem href={resolve('/settings/profile')} icon="user">{m.shell_profile()}</MenuItem>
					<MenuItem href={resolve('/settings')} icon="settings">{m.shell_settings()}</MenuItem>
					{#if user.role === 'admin'}
						<MenuItem href={resolve('/admin')} icon="shield">{m.shell_admin()}</MenuItem>
					{/if}
					<form method="POST" action={resolve('/sign-out')} role="none">
						<MenuItem type="submit" icon="sign-out">{m.shell_sign_out()}</MenuItem>
					</form>
				</Menu>
				<!-- Without JavaScript the menu cannot open: signing out stays a plain form. -->
				<noscript>
					<form method="POST" action={resolve('/sign-out')}>
						<Button type="submit" variant="quiet" icon="sign-out">{m.shell_sign_out()}</Button>
					</form>
				</noscript>
			</nav>
		{/if}
	</div>
</header>

<style>
	/* It stays at the top while the page scrolls, and lets the colour of the page show through. */
	.app-header {
		position: sticky;
		top: 0;
		z-index: 20;
		border-block-end: 2px solid var(--line);
		background-color: color-mix(in oklab, var(--surface-raised) 86%, transparent);
		backdrop-filter: blur(12px) saturate(1.4);
	}

	/*
	 * The logo is a box of its own, as tall as a place and centred in it: as an inline box it
	 * would sit on the line of the text and leave room for descenders below, so it stood higher
	 * than the places beside it.
	 */
	.logo-link {
		display: inline-flex;
		align-items: center;
		min-height: 2.75rem;
		margin-inline-end: 0.75rem;
	}

	.places {
		display: flex;
		gap: 0.25rem;
	}

	.place {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 2.75rem;
		padding-inline: 0.875rem;
		border: 2px solid transparent;
		border-radius: var(--radius-control);
		color: var(--ink);
		font-weight: 700;
		transition: background-color var(--motion-duration-press) var(--motion-ease-out);
	}

	.place:hover {
		background-color: var(--surface-sunken);
	}

	.place[aria-current='page'] {
		border-color: var(--accent-deep);
		border-block-end-width: 3px;
		background-color: var(--accent-tint);
		color: var(--accent-text);
	}

	/* On a phone the logo shows its mark and the places their icon alone; the names are still read. */
	@media (max-width: 40rem) {
		.logo-link {
			margin-inline-end: 0;
		}

		.place {
			padding-inline: 0.5rem;
		}

		.logo-link :global(.word),
		.place-label {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
	}
</style>
