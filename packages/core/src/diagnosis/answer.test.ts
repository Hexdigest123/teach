import { describe, expect, it } from 'vitest';
import { POLICY_V1, POLICY_V2 } from '../policy';
import { attempt } from '../status/fixtures';
import { defaultSkillContext, deriveSkill, effectiveStatuses, makeGraph } from '../status/index';
import type { SkillFold } from '../status/fold';
import { probeAnswerOf } from './answer';
import { replayDiagnosis, summariseDiagnosis } from './engine';
import { diagnosisOptionsOf } from './types';

const probe = { outcome: 'correct' as const, confidence: 4, skipped: false };

describe('probeAnswerOf', () => {
	it('reads a probe the status fold refuses as inconclusive under rules 2', () => {
		const ai = { ...probe, outcomeSource: 'ai' as const };
		expect(probeAnswerOf(ai, 'b', POLICY_V2, false).outcome).toBe('inconclusive');
		expect(probeAnswerOf(ai, 'b', POLICY_V1, false).outcome).toBe('correct');
		expect(probeAnswerOf({ ...probe, outcomeSource: 'key' }, 'b', POLICY_V2, false).outcome).toBe(
			'correct'
		);
		const selfGraded = { ...probe, outcomeSource: 'ai+self' as const };
		expect(probeAnswerOf(selfGraded, 'b', POLICY_V2, true).outcome).toBe('correct');
		expect(probeAnswerOf(selfGraded, 'b', POLICY_V2, false).outcome).toBe('inconclusive');
		expect(
			probeAnswerOf({ ...probe, outcome: 'pending', outcomeSource: null }, 'b', POLICY_V2, false)
				.outcome
		).toBe('pending');
	});

	it('keeps a skip a skip', () => {
		const skip = { outcome: 'incorrect' as const, outcomeSource: 'key' as const, confidence: 2 };
		expect(probeAnswerOf({ ...skip, skipped: true }, 'b', POLICY_V2, false)).toEqual({
			skillId: 'b',
			outcome: 'incorrect',
			confidence: null,
			skipped: true
		});
	});

	it('concludes no more than the fold: an AI-judged confident probe on b (b requires a)', () => {
		const graph = makeGraph(['a', 'b'], [{ from: 'a', to: 'b' }]);
		const log = [
			attempt({ skillId: 'b', mode: 'diagnose', outcomeSource: 'ai', confidence: 4, day: 0 })
		];
		const folds = new Map<string, SkillFold>([
			['a', deriveSkill([], POLICY_V2, defaultSkillContext).fold],
			['b', deriveSkill(log, POLICY_V2, defaultSkillContext).fold]
		]);
		const effective = effectiveStatuses(folds, graph, POLICY_V2);
		expect(effective.get('a')?.status).toBe('unseen');
		expect(effective.get('b')?.status).toBe('unseen');

		const answers = log.map((a) =>
			probeAnswerOf({ ...a, outcome: 'correct' }, 'b', POLICY_V2, false)
		);
		const state = replayDiagnosis(graph, answers, diagnosisOptionsOf(POLICY_V2));
		const summary = summariseDiagnosis(graph, state);
		expect(summary.known).toEqual([]);
		expect(summary.inferred).toEqual([]);
	});
});
