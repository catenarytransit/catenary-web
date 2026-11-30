import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	LAYER_SETTINGS_STORAGE_KEY,
	createDefaultLayerSettings,
	defaultRoutesMinZoom,
	loadLayerSettings
} from './layerSettings';

function stubLocalStorage(value: string | null) {
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => (key === LAYER_SETTINGS_STORAGE_KEY ? value : null),
		setItem: () => {}
	});
}

afterEach(() => vi.unstubAllGlobals());

describe('coach layer settings', () => {
	it('shows vehicles and stops but not routes by default, under its own settings key', () => {
		const settings = createDefaultLayerSettings();
		for (const part of ['visible', 'stops', 'stoplabels']) {
			expect(settings.coach[part], part).toBe(true);
		}
		for (const part of ['shapes', 'labelshapes']) {
			expect(settings.coach[part], part).toBe(false);
		}
		expect(settings.coach.routesMinZoom).toBe(defaultRoutesMinZoom('coach'));
	});

	it('adds coach to settings saved before the coach layer existed', () => {
		const saved = createDefaultLayerSettings();
		delete saved.coach;
		saved.bus.visible = false;
		stubLocalStorage(JSON.stringify(saved));

		const loaded = loadLayerSettings();
		expect(loaded.coach.visible).toBe(true);
		expect(loaded.coach.shapes).toBe(false);
		// the user's existing choices are kept
		expect(loaded.bus.visible).toBe(false);
	});

	it('keeps a coach choice the user already made', () => {
		const saved = createDefaultLayerSettings();
		saved.coach.visible = true;
		stubLocalStorage(JSON.stringify(saved));

		expect(loadLayerSettings().coach.visible).toBe(true);
	});

	it('uses the same default min zooms as before for the other layers', () => {
		expect(defaultRoutesMinZoom('bus')).toBe(11);
		expect(defaultRoutesMinZoom('localrail')).toBe(5);
		expect(defaultRoutesMinZoom('metro')).toBe(5);
		expect(defaultRoutesMinZoom('intercityrail')).toBe(3);
		expect(defaultRoutesMinZoom('other')).toBe(3);
	});
});
