import {
	GateInfrastructureError,
	type CaseCall,
	type CheckerSpec,
	type GateModels,
	type GatePorts,
	type GateSchemas,
	type Json,
	type SchemaIssues
} from '@teach/core';
import {
	VerifierProtocolError,
	VerifierSpecError,
	VerifierUnavailableError,
	answerPrimitive,
	answerSchemas,
	checkerSpecSchema,
	createVerifierClient,
	isPrimitive,
	type VerifierClient
} from '@teach/verify';
import {
	RunnerClient,
	RunnerError,
	type CallResult,
	type Runner,
	type RunResponse
} from '@teach/verify/runner';

/**
 * The ports of the gates over the clients of the verifier and the runner, for the worker and the
 * tests. The web app has its own binding of the same ports (`author/ports.ts`); the two do the
 * same and are kept apart only because the web app does not depend on this package.
 */

function issues(error: { issues: readonly { path: PropertyKey[]; message: string }[] }): string[] {
	return error.issues.slice(0, 6).map((issue) => {
		const path = issue.path.map(String).join('.');
		return path === '' ? issue.message : `${path}: ${issue.message}`;
	});
}

/** The stored specification carries `schema_version`; the verifier's schema does not know it. */
export function verifierSpec(spec: unknown): unknown {
	if (typeof spec !== 'object' || spec === null || Array.isArray(spec)) return spec;
	return Object.fromEntries(Object.entries(spec).filter(([name]) => name !== 'schema_version'));
}

export const gateSchemas: GateSchemas = {
	parseChecker(spec): SchemaIssues {
		const parsed = checkerSpecSchema.safeParse(verifierSpec(spec));
		return parsed.success ? { ok: true } : { ok: false, issues: issues(parsed.error) };
	},
	answerPrimitive: (spec) =>
		answerPrimitive(verifierSpec(spec) as Parameters<typeof answerPrimitive>[0]),
	parseAnswer(primitive, answer): SchemaIssues {
		if (!isPrimitive(primitive)) return { ok: false, issues: [`${primitive} is not a primitive`] };
		const parsed = answerSchemas[primitive].safeParse(answer);
		return parsed.success ? { ok: true } : { ok: false, issues: issues(parsed.error) };
	}
};

function toCall(result: CallResult): CaseCall {
	if (!result.ok)
		return {
			ok: false,
			error: { type: result.error.type, message: result.error.message },
			stdout: result.stdout
		};
	return typeof result.value === 'string'
		? { ok: true, value: result.value, stdout: result.stdout }
		: {
				ok: false,
				error: { type: 'BadResult', message: 'The program did not return a text.' },
				stdout: result.stdout
			};
}

export interface Services {
	verifier: VerifierClient;
	runner: Runner;
}

export function createGatePorts(
	services: Services,
	extra: { engine?: string; models?: GateModels } = {}
): GatePorts {
	return {
		schemas: gateSchemas,
		...(extra.models === undefined ? {} : { models: extra.models }),
		verifier: {
			...(extra.engine === undefined ? {} : { engine: extra.engine }),
			async check(spec: CheckerSpec, answer: Json) {
				try {
					const result = await services.verifier.check(verifierSpec(spec) as never, answer, {
						timeoutMs: 8000
					});
					return { verdict: result.verdict, reason: result.reason, message: result.message };
				} catch (error) {
					if (error instanceof VerifierSpecError)
						return { verdict: 'inconclusive', reason: 'invalid_answer', message: error.message };
					if (error instanceof VerifierUnavailableError || error instanceof VerifierProtocolError)
						throw new GateInfrastructureError(error.message);
					throw error;
				}
			}
		},
		runner: {
			async runCases(code, entry, seeds, limits) {
				let response: RunResponse;
				try {
					response = await services.runner.run({
						code,
						entry,
						inputs: seeds.map((seed) => [{ int: String(seed) }]),
						limits: { wallSeconds: limits.wallSeconds, inputSeconds: limits.callSeconds }
					});
				} catch (error) {
					if (error instanceof RunnerError) throw new GateInfrastructureError(error.message);
					throw error;
				}
				return {
					status: response.status,
					...(response.loadError ? { loadError: response.loadError.error } : {}),
					results: response.results.map(toCall),
					isolation:
						response.isolation.level === 'gvisor'
							? response.isolation.name
							: `${response.isolation.name} (${response.isolation.level})`
				};
			}
		}
	};
}

export interface ServiceUrls {
	verifierUrl: string;
	runnerUrl: string;
}

/** Real clients, and the engine version of the verifier for the report. */
export async function connectServices(urls: ServiceUrls, models?: GateModels): Promise<GatePorts> {
	const verifier = createVerifierClient({ baseUrl: urls.verifierUrl });
	const runner = new RunnerClient({ baseUrl: urls.runnerUrl });
	let engine: string | undefined;
	try {
		engine = (await verifier.health()).engine;
	} catch {
		// The gates report the service as unreachable themselves.
	}
	return createGatePorts(
		{ verifier, runner },
		{ ...(engine ? { engine } : {}), ...(models ? { models } : {}) }
	);
}
