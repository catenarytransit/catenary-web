import { writable } from 'svelte/store';

export const TILE_BOUNDARIES_STORAGE_KEY = 'map-tile-boundaries-debug';
export const tileBoundariesEnabled = writable(false);

export function loadTileBoundaryPreference(searchParams: URLSearchParams): void {
	// Keep the existing ?tilebounds shortcut as an override for this page load.
	tileBoundariesEnabled.set(
		searchParams.has('tilebounds') || localStorage.getItem(TILE_BOUNDARIES_STORAGE_KEY) === 'true'
	);
}

export function setTileBoundariesEnabled(enabled: boolean): void {
	tileBoundariesEnabled.set(enabled);
	localStorage.setItem(TILE_BOUNDARIES_STORAGE_KEY, String(enabled));
}
