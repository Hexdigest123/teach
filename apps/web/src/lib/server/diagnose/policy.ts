import type { PolicyParams } from '@teach/core';
import { getPolicy, type Db } from '@teach/db';

/**
 * The parameters of the policy a course is judged under (`course.policy_version`), with every key
 * present. Never the newest policy and never a built-in constant: a course whose policy row is
 * missing is an error, not a silent change of rules.
 */
export async function loadPolicyParams(db: Db, version: number): Promise<PolicyParams> {
	const row = await getPolicy(db, version);
	if (!row) throw new Error(`policy version ${version} is not stored`);
	return row.params as PolicyParams;
}
