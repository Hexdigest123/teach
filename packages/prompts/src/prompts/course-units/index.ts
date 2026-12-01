import { z } from 'zod';
import { definePrompt, untrusted, untrustedDataRule } from '../../define';
import role from './01-role';
import task from './02-task';

/** Groups the approved skills of a course into named topic units in prerequisite order. */
export const courseUnits = definePrompt({
	id: 'course.units',
	version: 1,
	role: 'author',
	fragments: [role, task, untrustedDataRule],
	output: z.object({
		units: z.array(
			z.object({
				title: z.string(),
				summary: z.string().nullable(),
				skills: z.array(z.string())
			})
		)
	})
});

export interface CourseUnitsSkill {
	slug: string;
	name: string;
	kind: string;
	examWeight: number;
	/** Empty when the skill has none. */
	description: string;
}

export interface CourseUnitsMessageInput {
	locale: 'de' | 'en';
	/** In prerequisite order. */
	skills: readonly CourseUnitsSkill[];
	/** By slug: `from` is needed before `to`. */
	requires: readonly { from: string; to: string }[];
	/** What was wrong with the previous answer, when the model is asked again. */
	errors?: readonly string[];
}

/** The longest description of a skill that goes into the message; the unit needs the gist. */
const MAX_DESCRIPTION = 200;

function shorten(text: string): string {
	const flat = text.replace(/\s+/g, ' ').trim();
	return flat.length > MAX_DESCRIPTION ? `${flat.slice(0, MAX_DESCRIPTION - 3)}...` : flat;
}

/** The user message of `course.units`. The skills and their edges come from uploads, so they are data. */
export function courseUnitsMessage(input: CourseUnitsMessageInput): string {
	const skills = input.skills
		.map((skill) => {
			const head = `${skill.slug}: ${skill.name} (${skill.kind}, exam weight ${skill.examWeight})`;
			const description = shorten(skill.description);
			return description === '' ? head : `${head} - ${description}`;
		})
		.join('\n');
	const requires = input.requires.map((edge) => `${edge.from} -> ${edge.to}`).join('\n');
	const parts = [
		`Language of the course: ${input.locale === 'de' ? 'German (de)' : 'English (en)'}. Write the titles and summaries in it.`,
		`The ${input.skills.length} skills in prerequisite order:`,
		untrusted('skills', skills),
		'The requires edges:',
		untrusted('requires', requires === '' ? '(none)' : requires)
	];
	if (input.errors !== undefined && input.errors.length > 0) {
		parts.push(
			`Your previous answer was not valid. Answer again with every skill in exactly one unit and fix these errors:\n${input.errors.map((error) => `- ${error}`).join('\n')}`
		);
	}
	return parts.join('\n\n');
}
