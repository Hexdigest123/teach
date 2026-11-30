import { downloadExport } from '#lib/server/account-data/account-data.ts';
import { accountDataDeps } from '#lib/server/account-data/services.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
	downloadExport(accountDataDeps(), event, event.params.id);
