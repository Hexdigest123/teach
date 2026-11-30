import {
	GateInfrastructureError,
	type CaseCall,
	type CheckerSpec,
	type GatePorts,
	type GateSchemas,
	type Json,
	type SchemaIssues
} from '@teach/core';
import {
	RunnerClient,
	RunnerError,
	type CallResult,
	type Runner,
	type RunResponse
} from '@teach/verify/runner';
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

/** The zod schemas of `@teach/verify` in the shape the gates ask for. */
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

/** What a call returned, when the program returned one JSON text. */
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

export interface GateServices {
	verifier: VerifierClient;
	runner: Runner;
}

/** The ports of the gates over the clients of the verifier and the runner. */
export function createGatePorts(services: GateServices, engine?: string): GatePorts {
	return {
		schemas: gateSchemas,
		verifier: {
			...(engine === undefined ? {} : { engine }),
			async check(spec: CheckerSpec, answer: Json) {
				try {
					const result = await services.verifier.check(verifierSpec(spec) as never, answer, {
						timeoutMs: 8000
					});
					return {
						verdict: result.verdict,
						reason: result.reason,
						message: result.message
					};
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
export async function connectGateServices(urls: ServiceUrls): Promise<GatePorts> {
	const verifier = createVerifierClient({ baseUrl: urls.verifierUrl });
	const runner = new RunnerClient({ baseUrl: urls.runnerUrl });
	let engine: string | undefined;
	try {
		engine = (await verifier.health()).engine;
	} catch {
		// The gates report the service as unreachable themselves.
	}
	return createGatePorts({ verifier, runner }, engine);
}
