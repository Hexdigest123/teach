/**
 * Whether the page is a session screen: during a check, the placement, an introduction or a mock
 * exam that is sat, nothing but the task is on screen, so neither the app header nor the tab bar
 * of the course is shown. The start page of the study route is one of them: it brings its own
 * header and an exit link back to the course.
 */
export function isSessionScreen(routeId: string | null, data: unknown): boolean {
	return (
		routeId === '/courses/[id]/study' ||
		routeId === '/courses/[id]/diagnose' ||
		routeId === '/courses/[id]/introduce' ||
		// The mock exam while it is sat; its start and its result have the header.
		(routeId === '/courses/[id]/mock/[examId]' && (data as { state?: string }).state === 'sitting')
	);
}
