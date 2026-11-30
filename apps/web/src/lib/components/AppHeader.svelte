<script lang="ts">
	import { resolve } from '$app/paths';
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
</script>

<!--
	@component
	The top of every page: the logo, the language and colour scheme menus and,
	for someone who is signed in, the account menu with the picture and name
	of the person, their profile, their settings, for admins the admin area,
	and the way out. This is a stopgap that stands until the navigation of the
	app (bottom bar and left rail) replaces it, so it is kept in one place.
-->
<header class="border-b-2 border-line bg-surface-raised">
	<div class="mx-auto flex max-w-5xl items-center gap-1 px-4 py-2 sm:gap-2">
		<a href={resolve('/')} class="mr-auto rounded-control">
			<Logo size="sm" />
		</a>
		<LanguageSwitch signedIn={user !== null} />
		<ThemeSwitch {theme} />
		{#if user !== null}
			<nav aria-label={m.shell_account()}>
				<Menu label={m.shell_account()} value={who} align="end">
					{#snippet trigger()}
						<Avatar name={user.name} email={user.email} size="sm" />
						<span class="hidden max-w-40 truncate sm:inline">{who}</span>
						<Icon name="chevron-down" size="sm" class="hidden sm:inline" />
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
