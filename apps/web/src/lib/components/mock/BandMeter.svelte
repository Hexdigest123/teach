<script lang="ts">
	interface Props {
		/** The band, in percent of the points. */
		low: number;
		high: number;
		/** The result, in percent of the points; absent while it is not final. */
		result?: number | null;
		/** Says in words what the picture shows. */
		label: string;
	}

	let { low, high, result = null, label }: Props = $props();

	const clamp = (value: number) => Math.min(100, Math.max(0, value));
</script>

<!--
	@component
	A scale from 0 to 100 percent with the predicted band as a filled stretch and the result as a
	bar across it. The words next to it say the same, so the picture is never the only carrier.
-->
<div class="meter">
	<div class="track" role="img" aria-label={label}>
		<span class="band" style:left="{clamp(low)}%" style:width="{clamp(high) - clamp(low)}%"></span>
		{#if result !== null}
			<span class="result" style:left="{clamp(result)}%"></span>
		{/if}
	</div>
	<div class="scale" aria-hidden="true">
		<span>0</span>
		<span>50</span>
		<span>100</span>
	</div>
</div>

<style>
	.meter {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.track {
		position: relative;
		height: 1.75rem;
		border: 2px solid var(--line);
		border-radius: var(--radius-control);
		background-color: var(--surface-raised);
	}

	.band {
		position: absolute;
		top: 0;
		bottom: 0;
		min-width: 2px;
		background-color: var(--check);
		border-inline: 2px solid var(--check-deep);
	}

	.result {
		position: absolute;
		top: -0.375rem;
		bottom: -0.375rem;
		width: 0.375rem;
		margin-left: -0.1875rem;
		border-radius: 0.125rem;
		background-color: var(--ink);
	}

	.scale {
		display: flex;
		justify-content: space-between;
		color: var(--ink-muted);
		font-size: 0.75rem;
		font-variant-numeric: tabular-nums;
	}
</style>
