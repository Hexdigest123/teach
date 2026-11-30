import { readFileSync } from 'node:fs';
import type { Db } from '@teach/db';
import { insertJobRun } from '@teach/db';
import { VerifierUnavailableError, type CheckResult, type VerifierClient } from '@teach/verify';
import type { StudyDeps } from '../study/service.ts';

/** The fixture photo of the handwriting tests: a small JPEG. */
export const fixturePhoto = (name = 'base.jpg'): Uint8Array =>
	new Uint8Array(
		readFileSync(new URL(`../../../../../../tests/fixtures/handwriting/${name}`, import.meta.url))
	);

/** The request that the browser sends: the task and the pages as a multipart form. */
export function uploadRequest(
	sessionId: string,
	itemId: string,
	pages: { bytes: Uint8Array; name?: string }[]
): Request {
	const form = new FormData();
	form.set('sessionId', sessionId);
	form.set('itemId', itemId);
	for (const [index, page] of pages.entries()) {
		form.append(
			'photo',
			new File([page.bytes as Uint8Array<ArrayBuffer>], page.name ?? `page-${index}.jpg`, {
				type: 'image/jpeg'
			})
		);
	}
	return new Request('http://localhost/upload', { method: 'POST', body: form });
}

/** A verifier that compares with the stored expectation, as the one of the study tests does. */
export function comparingVerifier(): VerifierClient {
	return {
		check(spec, answer) {
			const expected = (spec as { expected?: unknown }).expected;
			const right = JSON.stringify(expected) === JSON.stringify(answer);
			const result: CheckResult = {
				verdict: right ? 'correct' : 'incorrect',
				score: right ? 1 : 0,
				reason: null,
				message: null,
				details: {},
				primitive: spec.primitive,
				source: 'cas',
				engine: 'fake-1',
				elapsed_ms: 1
			};
			return Promise.resolve(result);
		},
		health: () => Promise.reject(new VerifierUnavailableError('network', 'unused')),
		primitives: () => Promise.reject(new Error('unused'))
	};
}

/** The study dependencies of a test: the comparing verifier, and a queue that records. */
export function studyDeps(db: Db): StudyDeps {
	return {
		db,
		check: { verifier: comparingVerifier() },
		enqueueCheck: () => Promise.resolve(),
		enqueueExplanation: async (target) => {
			await insertJobRun(db, {
				kind: 'explain.attempt',
				queue: 'verdict',
				entityType: 'attempt',
				entityId: target.attemptId,
				userId: target.userId,
				courseId: target.courseId,
				inputHash: 'x',
				input: { schema_version: 1, attemptId: target.attemptId, locale: target.locale }
			});
		}
	};
}
