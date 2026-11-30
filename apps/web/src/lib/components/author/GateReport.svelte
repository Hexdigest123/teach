<script lang="ts">
	import Alert from '#lib/components/Alert.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Disclosure from '#lib/components/Disclosure.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import {
		formatMath,
		type Counterexample,
		type GateFailure,
		type GateResult,
		type GateStatus,
		type Json,
		type ValidationReport
	} from '@teach/core';
	import {
		failureTitle,
		gateStatusLabel,
		gateTitle,
		reportLabel,
		skipReasonLabel
	} from './labels.ts';

	interface Props {
		report: ValidationReport;
		/** When the run was, written for this reader. */
		ranAt: string;
	}

	let { report, ranAt }: Props = $props();

	const tone: Record<GateStatus, 'correct' | 'incorrect' | 'inconclusive' | 'neutral'> = {
		passed: 'correct',
		failed: 'incorrect',
		error: 'inconclusive',
		warning: 'inconclusive',
		skipped: 'neutral'
	};
	const icon = {
		passed: 'check',
		failed: 'close',
		error: 'warning',
		warning: 'warning',
		skipped: undefined
	} as const;
	const skippedBecause = (reason: string): string =>
		/^G\d$/.test(reason)
			? m.author_gate_skipped_because({ gate: reason })
			: (skipReasonLabel[reason]?.() ?? reason);

	const alertTone = $derived(
		report.overall === 'passed' ? 'success' : report.overall === 'failed' ? 'error' : 'warning'
	);

	const shown = (value: Json): string => formatMath(value);
	const evidenceRows = (evidence: Json | undefined): [string, string][] => {
		if (evidence === undefined || evidence === null) return [];
		if (typeof evidence !== 'object' || Array.isArray(evidence)) return [['', shown(evidence)]];
		return Object.entries(evidence).map(([key, value]) => [
			key,
			typeof value === 'string' ? value : JSON.stringify(value)
		]);
	};
	const statRows = (gate: GateResult): [string, string][] =>
		Object.entries(gate.stats).map(([key, value]) => [
			key,
			Array.isArray(value) ? (value.length === 0 ? '-' : value.join(', ')) : String(value)
		]);
	const code = (failure: GateFailure) => failureTitle[failure.code]?.() ?? failure.code;
	const example = (counter: Counterexample) => [
		[m.author_example_input(), shown(counter.params)],
		[m.author_example_correct(), shown(counter.correct)],
		[m.author_example_tried(), shown(counter.tried)],
		[m.author_example_verdict(), counter.verdict]
	];
</script>

<section aria-labelledby="report-heading" class="grid gap-4">
	<h2 id="report-heading" class="text-heading">{m.author_report_heading()}</h2>
	<Alert tone={alertTone} title={reportLabel[report.overall]?.() ?? report.overall}>
		<time datetime={report.ran_at}>{ranAt}</time>
		{#if report.isolation}
			<span> · {m.author_report_isolation({ name: report.isolation })}</span>
		{/if}
	</Alert>

	<ol class="grid gap-3">
		{#each report.gates as gate (gate.id)}
			<li>
				<Card as="article" aria-labelledby={`gate-${gate.id}`}>
					<div class="flex flex-wrap items-center gap-3">
						<h3 id={`gate-${gate.id}`} class="font-medium">
							<span class="font-mono">{gate.id}</span>
							{gateTitle[gate.id]()}
						</h3>
						<Chip tone={tone[gate.status]} icon={icon[gate.status]}>
							{gateStatusLabel[gate.status]()}
						</Chip>
						{#if gate.status !== 'skipped'}
							<span class="ml-auto text-caption text-ink-muted">
								{m.author_gate_duration({ ms: gate.duration_ms })}
							</span>
						{/if}
					</div>

					{#if gate.status === 'skipped'}
						<p class="mt-2 text-caption text-ink-muted">
							{skippedBecause(String(gate.stats['reason'] ?? ''))}
						</p>
					{/if}

					{#each gate.failures as failure, index (index)}
						<div class="mt-4 border-t border-line pt-4">
							<p class="font-medium">{code(failure)}</p>
							<p class="text-caption text-ink-muted">{failure.message}</p>
							{#if failure.seed !== undefined}
								<p class="text-caption text-ink-muted">
									{m.author_failure_seed({ seed: failure.seed })}
								</p>
							{/if}
							{#if failure.counterexample}
								<dl
									class="mt-3 grid gap-x-4 gap-y-1 text-caption sm:grid-cols-[max-content_minmax(0,1fr)]"
								>
									<dt class="col-span-full font-medium text-ink-muted">
										{m.author_example_heading({ label: failure.counterexample.label })}
									</dt>
									{#each example(failure.counterexample) as [name, value] (name)}
										<dt class="text-ink-muted">{name}</dt>
										<dd class="font-mono break-words">{value}</dd>
									{/each}
								</dl>
							{/if}
							{#if evidenceRows(failure.evidence).length > 0}
								<dl
									class="mt-3 grid gap-x-4 gap-y-1 text-caption sm:grid-cols-[max-content_minmax(0,1fr)]"
								>
									{#each evidenceRows(failure.evidence) as [name, value] (name + value)}
										{#if name !== ''}<dt class="text-ink-muted">{name}</dt>{/if}
										<dd class={`font-mono break-words ${name === '' ? 'col-span-full' : ''}`}>
											{value}
										</dd>
									{/each}
								</dl>
							{/if}
						</div>
					{/each}

					{#if gate.status !== 'skipped' && statRows(gate).length > 0}
						<div class="mt-4">
							<Disclosure summary={m.author_gate_details()}>
								<dl
									class="grid gap-x-4 gap-y-1 text-caption sm:grid-cols-[max-content_minmax(0,1fr)]"
								>
									{#each statRows(gate) as [name, value] (name)}
										<dt class="text-ink-muted">{name}</dt>
										<dd class="font-mono break-words">{value}</dd>
									{/each}
								</dl>
							</Disclosure>
						</div>
					{/if}
				</Card>
			</li>
		{/each}
	</ol>
</section>
