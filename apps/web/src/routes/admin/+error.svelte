<script lang="ts">
	import { page } from '$app/state';
	import { pageTitle } from '#lib/brand.ts';
	import ErrorState from '#lib/components/ErrorState.svelte';
	import { m } from '#lib/paraglide/messages.js';
</script>

<svelte:head>
	<title>{pageTitle(m.admin_error_title())}</title>
</svelte:head>

<ErrorState
	size="dense"
	title={m.admin_error_title()}
	text={m.admin_error_text()}
	retryLabel={m.admin_error_retry()}
	onretry={() => location.reload()}
	detailsLabel={m.admin_error_details()}
	details={m.admin_error_status({ status: page.status, message: page.error?.message ?? '' })}
/>
