import {
	deleteAccountAction,
	handOverAction,
	loadAccountData,
	requestExportAction
} from '#lib/server/account-data/account-data.ts';
import { accountDataDeps } from '#lib/server/account-data/services.ts';
import type { Actions, PageServerLoad } from './$types';

// Each one asks for a signed-in person itself: an action does not run the loads.
export const load: PageServerLoad = (event) => loadAccountData(accountDataDeps(), event);

export const actions = {
	export: (event) => requestExportAction(accountDataDeps(), event),
	handover: (event) => handOverAction(accountDataDeps(), event),
	delete: (event) => deleteAccountAction(accountDataDeps(), event)
} satisfies Actions;
