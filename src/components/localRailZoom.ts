// Use the same physical-screen breakpoint as the realtime bus subscription.
// Keep the legacy small-screen layer zooms; use exact zooms for subscriptions.
export const DESKTOP_LOCAL_RAIL_MIN_ZOOM = 7;
export const SMALL_SCREEN_LOCAL_RAIL_MIN_ZOOM = 5;

function isDesktopScreen(shortestScreenSide: number): boolean {
	return shortestScreenSide >= 768;
}

function shortestScreenSide(): number {
	return Math.min(window.screen.width, window.screen.height);
}

export function shouldRequestLocalRail(
	zoom: number,
	screenSide = shortestScreenSide()
): boolean {
	return isDesktopScreen(screenSide)
		? zoom >= DESKTOP_LOCAL_RAIL_MIN_ZOOM
		: zoom >= SMALL_SCREEN_LOCAL_RAIL_MIN_ZOOM;
}

export function localRailLayerMinZoom(
	existingMinZoom: number,
	screenSide = shortestScreenSide()
): number {
	return isDesktopScreen(screenSide)
		? Math.max(existingMinZoom, DESKTOP_LOCAL_RAIL_MIN_ZOOM)
		: existingMinZoom;
}
