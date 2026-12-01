import { z } from 'zod';
import { definePrompt, untrusted, untrustedDataRule } from '../../define';
import role from './01-role';
import ladder from './02-ladder';

/** The tutor of practice mode, written by the tutor slot and streamed to the learner. */
export const tutorPractice = definePrompt({
	id: 'tutor.practice',
	version: 2,
	role: 'tutor',
	fragments: [role, ladder, untrustedDataRule],
	// Streamed text, not an object: the schema only states that the reply is plain Markdown.
	output: z.string()
});

export interface TutorTurn {
	role: 'learner' | 'tutor';
	text: string;
}

export interface TutorMessageInput {
	locale: 'de' | 'en';
	/** The rung the learner has reached, 0 to 4. */
	rung: number;
	taskMd: string;
	skillName: string | null;
	/** Written by the author for the rungs reached so far, in order. */
	authoredHints: readonly string[];
	/** Only at rung 3 and above: the first step of the reference solution. */
	firstStepMd: string | null;
	/** Only at rung 4. */
	solutionMd: string | null;
	/** After a wrong answer: the learner's first wrong step as a verifier found it, numbered from 1. */
	wrongStep?: { line: number; textMd: string } | null;
	/** `hint`: write the hint of the rung. `chat`: answer the learner's message. */
	request: 'hint' | 'chat';
	history: readonly TutorTurn[];
	message: string | null;
}

export const MAX_TUTOR_TURNS = 10;
export const MAX_TUTOR_TEXT = 2000;

/** The messages of one tutor call: the situation first, then the conversation, the learner's words as data. */
export function tutorMessages(
	input: TutorMessageInput
): { role: 'user' | 'assistant'; content: string }[] {
	const language = input.locale === 'de' ? 'German' : 'English';
	const lines = [
		`Language: ${language}`,
		`Rung reached: ${input.rung}`,
		input.skillName === null ? 'Skill: not named' : `Skill: ${input.skillName}`,
		untrusted('task', input.taskMd)
	];
	if (input.authoredHints.length > 0) {
		lines.push(untrusted('hints of the author', input.authoredHints.join('\n\n')));
	}
	if (input.firstStepMd !== null) lines.push(untrusted('first step', input.firstStepMd));
	if (input.solutionMd !== null) lines.push(untrusted('reference solution', input.solutionMd));
	if (input.wrongStep) {
		lines.push(
			`First wrong step of the learner, found by the verifier: step ${input.wrongStep.line}`
		);
		lines.push(untrusted('wrong step', input.wrongStep.textMd));
	}
	lines.push(
		input.request === 'hint'
			? `Write the hint of rung ${input.rung} now.`
			: 'The conversation follows. Answer the last message of the learner.'
	);
	const messages: { role: 'user' | 'assistant'; content: string }[] = [
		{ role: 'user', content: lines.join('\n\n') }
	];
	if (input.request === 'chat') {
		for (const turn of input.history.slice(-MAX_TUTOR_TURNS)) {
			const last = messages[messages.length - 1]!;
			const role = turn.role === 'tutor' ? 'assistant' : 'user';
			const content = turn.role === 'tutor' ? turn.text : untrusted('learner message', turn.text);
			if (last.role === role) last.content += `\n\n${content}`;
			else messages.push({ role, content });
		}
		const content = untrusted('learner message', input.message ?? '');
		const last = messages[messages.length - 1]!;
		if (last.role === 'user') last.content += `\n\n${content}`;
		else messages.push({ role: 'user', content });
	}
	return messages;
}
