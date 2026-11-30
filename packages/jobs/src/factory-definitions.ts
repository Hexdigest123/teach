import { z } from 'zod';
import { defineJob } from './definition';

/**
 * The jobs of the item factory (docs/06, stages 7 to 9). Each is keyed by what it works on and
 * a hash of its input, so that work that was done is not done again: the input of a skill's job
 * holds a hash of the material it generates from and of the templates it already has, the input
 * of a validation holds the fingerprint of the template, so that an edit is validated anew and
 * an unchanged template is not.
 */

const uuid = z.uuid();
const hash = z.string().regex(/^[0-9a-f]{16,64}$/);

/**
 * Goes through the approved skills in descending order of exam weight and queues the generation
 * for each. `skillSetHash` covers the approved skills and the material they point to.
 */
export const factoryCourse = defineJob({
	kind: 'factory.course',
	queue: 'generate',
	entityType: 'course',
	input: z.object({ courseId: uuid, skillSetHash: hash }),
	retry: { attempts: 3, delayMs: 5_000 }
});

/** Writes the templates of one skill: one per source task that has none, probes, a worked example. */
export const factoryGenerateSkill = defineJob({
	kind: 'factory.generate-skill',
	queue: 'generate',
	entityType: 'skill',
	input: z.object({ courseId: uuid, skillId: uuid, materialHash: hash }),
	retry: { attempts: 3, delayMs: 5_000 }
});

/** Runs the gates on a draft template and stores the report. */
export const factoryValidateTemplate = defineJob({
	kind: 'factory.validate-template',
	queue: 'validate',
	entityType: 'item_template',
	input: z.object({ courseId: uuid, templateId: uuid, fingerprint: hash }),
	retry: { attempts: 3, delayMs: 5_000 }
});

/** Makes variants of an approved template until it has `target`; used for the first batch and for top-ups. */
export const factoryVariants = defineJob({
	kind: 'factory.variants',
	queue: 'generate',
	entityType: 'item_template',
	input: z.object({
		courseId: uuid,
		templateId: uuid,
		target: z.number().int().min(1).max(200),
		fingerprint: hash
	}),
	retry: { attempts: 3, delayMs: 5_000 }
});
