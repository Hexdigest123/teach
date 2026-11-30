import { POLICY_V1, type PolicyParams } from '@teach/core';
import { getLatestPolicy, type Db } from '@teach/db';

/** The parameters of the newest policy; the built-in first version when none is stored. */
export async function loadPolicyParams(db: Db): Promise<PolicyParams> {
	try {
		const current = await getLatestPolicy(db);
		return (current?.params as PolicyParams | undefined) ?? POLICY_V1;
	} catch {
		return POLICY_V1;
	}
}
