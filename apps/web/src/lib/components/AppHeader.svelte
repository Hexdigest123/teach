<script lang="ts">
	import { resolve } from '$app/paths';
	import Button from '#lib/components/Button.svelte';
	import LanguageSwitch from '#lib/components/LanguageSwitch.svelte';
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

	// The look of a quiet dense Button, so that the links and the sign-out button match.
	const linkClass =
		'inline-flex min-h-8 items-center rounded-control px-3 text-sm font-bold text-accent-text hover:bg-accent-tint';
</script>

<!--
	@component
	The top of every page: the name of the app, the switches and, for someone who
	is signed in, who they are, the links to their settings and, for admins, to
	the admin area, and the way out. This is a stopgap that stands until the
	navigation of the app (bottom bar and left rail) replaces it, so it is kept
	in one place.
-->
<header class="border-b-2 border-line bg-surface-raised">
	<div class="mx-auto flex max-w-5xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
		<a href={resolve('/')} class="mr-auto text-2xl font-black tracking-tight text-accent-text">
			teach
		</a>
		<div class="flex items-center gap-2 sm:order-last">
			<LanguageSwitch />
			<ThemeSwitch {theme} />
		</div>
		{#if user !== null}
			<!-- On a phone the account has a row of its own below the name of the app. -->
			<nav
				aria-label={m.shell_account()}
				class="order-last -mx-3 flex w-full flex-wrap items-center gap-x-1 sm:order-none sm:mx-0 sm:w-auto"
			>
				<span
					class="w-full truncate px-3 text-caption text-ink-muted sm:w-auto sm:max-w-xs sm:text-base sm:font-medium sm:text-ink"
				>
					{user.name === '' ? user.email : user.name}
				</span>
				<!-- The settings page is built by another work item; its route is not in the route types yet. -->
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
				<a href="/settings" class={linkClass}>{m.shell_settings()}</a>
				{#if user.role === 'admin'}
					<a href={resolve('/admin')} class={linkClass}>{m.shell_admin()}</a>
				{/if}
				<form method="POST" action={resolve('/sign-out')}>
					<Button type="submit" variant="quiet" size="dense">{m.shell_sign_out()}</Button>
				</form>
			</nav>
		{/if}
	</div>
</header>
