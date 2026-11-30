import { getProofDeps } from '../proofs/deps.ts';
import { getStudyDeps } from '../study/deps.ts';
import type { MockDeps } from './service.ts';

/** The study dependencies with the real clock. */
export function getMockDeps(): MockDeps {
	return {
		...getStudyDeps(),
		now: () => new Date(),
		enqueueAssessments: (target) => getProofDeps().enqueueAssessments(target)
	};
}
