import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import {
	TILE_BOUNDARIES_STORAGE_KEY,
	loadTileBoundaryPreference,
	setTileBoundariesEnabled,
	tileBoundariesEnabled
} from './tileBoundaryDebug';

let storage: Map<string, string>;

beforeEach(() => {
	storage = new Map();
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => storage.get(key) ?? null,
		setItem: (key: string, value: string) => storage.set(key, value)
	});
	tileBoundariesEnabled.set(false);
});

afterEach(() => {
	tileBoundariesEnabled.set(false);
	vi.unstubAllGlobals();
});

describe('tile boundary diagnostics', () => {
	it('defaults to off', () => {
		loadTileBoundaryPreference(new URLSearchParams());
		expect(get(tileBoundariesEnabled)).toBe(false);
	});

	it('updates immediately and restores the saved preference on startup', () => {
		const map = { showTileBoundaries: false };
		const unsubscribe = tileBoundariesEnabled.subscribe((enabled) => {
			map.showTileBoundaries = enabled;
		});
		setTileBoundariesEnabled(true);
		expect(map.showTileBoundaries).toBe(true);
		expect(storage.get(TILE_BOUNDARIES_STORAGE_KEY)).toBe('true');

		tileBoundariesEnabled.set(false);
		loadTileBoundaryPreference(new URLSearchParams());
		expect(map.showTileBoundaries).toBe(true);

		setTileBoundariesEnabled(false);
		expect(map.showTileBoundaries).toBe(false);
		loadTileBoundaryPreference(new URLSearchParams());
		expect(map.showTileBoundaries).toBe(false);
		unsubscribe();
	});

	it('preserves the legacy URL flag without changing the saved preference', () => {
		storage.set(TILE_BOUNDARIES_STORAGE_KEY, 'false');
		loadTileBoundaryPreference(new URLSearchParams('tilebounds'));
		expect(get(tileBoundariesEnabled)).toBe(true);
		expect(storage.get(TILE_BOUNDARIES_STORAGE_KEY)).toBe('false');
		setTileBoundariesEnabled(false);
		expect(get(tileBoundariesEnabled)).toBe(false);
	});
});
