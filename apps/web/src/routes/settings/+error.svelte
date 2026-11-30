<script lang="ts">
	import { page } from '$app/state';
	import { pageTitle } from '#lib/brand.ts';
	import ErrorState from '#lib/components/ErrorState.svelte';
	import { m } from '#lib/paraglide/messages.js';
</script>

<svelte:head>
	<title>{pageTitle(m.settings_error_title())}</title>
</svelte:head>

<ErrorState
	title={m.settings_error_title()}
	text={m.settings_error_text()}
	retryLabel={m.settings_error_retry()}
	onretry={() => location.reload()}
	detailsLabel={m.settings_error_details()}
	details={m.settings_error_status({ status: page.status, message: page.error?.message ?? '' })}
/>
