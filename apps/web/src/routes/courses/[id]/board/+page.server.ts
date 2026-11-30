import { joinBoardAction, leaveBoardAction, loadBoardPage } from '#lib/server/board/board.ts';
import { boardDeps } from '#lib/server/sharing/services.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadBoardPage(boardDeps(), event, event.params.id);

export const actions = {
	join: (event) => joinBoardAction(boardDeps(), event, event.params.id),
	leave: (event) => leaveBoardAction(boardDeps(), event, event.params.id)
} satisfies Actions;
