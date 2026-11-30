import { studyCheck, type InputOf } from '@teach/jobs';
import { checkAttempt } from '@teach/verify/attempt';
import {
	createVerifierClient,
	defaultVerifierUrl,
	queuedBudget,
	type CheckDeps
} from '@teach/verify';
import { RunnerClient } from '@teach/verify/runner';
import type { JobHandler } from '../handler';

const defaultRunnerUrl = 'http://127.0.0.1:8002';

/** The verifier and the runner at the addresses of the environment, made when first needed. */
let shared: CheckDeps | undefined;
export function checkDepsFromEnvironment(env: NodeJS.ProcessEnv = process.env): CheckDeps {
	shared ??= {
		verifier: createVerifierClient({ baseUrl: env.VERIFIER_URL ?? defaultVerifierUrl }),
		runner: new RunnerClient({ baseUrl: env.RUNNER_URL ?? defaultRunnerUrl })
	};
	return shared;
}

/**
 * Checks an attempt that the request could not decide. A check that cannot finish throws, and
 * the queue tries again after a wait; on the last try the attempt gets an inconclusive verdict,
 * so that the learner is never left with a pending answer and never judged for our failure.
 */
export function createStudyCheckHandler(
	deps: () => CheckDeps
): JobHandler<InputOf<typeof studyCheck>> {
	return async (context) => {
		const final = context.attempt >= studyCheck.retry.attempts;
		const outcome = await checkAttempt(context.db, deps(), context.input.attemptId, {
			budget: queuedBudget,
			final
		});
		if (outcome.kind === 'retry') throw new Error(`The check could not finish: ${outcome.reason}`);
		await context.commit();
	};
}

export const studyCheckHandler = createStudyCheckHandler(() => checkDepsFromEnvironment());
