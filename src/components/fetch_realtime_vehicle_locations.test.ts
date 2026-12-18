import { afterEach, expect, it, vi } from 'vitest';
import { updateMap } from '../spruce_websocket';
import { fetch_realtime_vehicle_locations } from './fetch_realtime_vehicle_locations';

vi.mock('../spruce_websocket', () => ({ updateMap: vi.fn() }));

afterEach(() => {
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

it.each([
	{ width: 390, threshold: 5 },
	{ width: 1280, threshold: 7 }
])('updates rail subscriptions via Spruce alone at width $width', ({ width, threshold }) => {
	vi.stubGlobal('window', { screen: { width, height: 900 } });
	const fetchSpy = vi.fn();
	vi.stubGlobal('fetch', fetchSpy);
	const layers = {
		bus: { visible: false },
		intercityrail: { visible: true },
		localrail: { visible: true },
		other: { visible: false }
	};
	let zoom = threshold - 0.1;
	const map = {
		getZoom: () => zoom,
		getBounds: () => ({
			getNorth: () => 34.1,
			getSouth: () => 34,
			getWest: () => -118.3,
			getEast: () => -118.2
		})
	} as unknown as maplibregl.Map;

	const initial = fetch_realtime_vehicle_locations(layers, map);
	expect(updateMap).toHaveBeenNthCalledWith(1, { categories: ['rail'], bounds_input: initial });
	zoom = threshold;
	const next = fetch_realtime_vehicle_locations(layers, map);
	expect(updateMap).toHaveBeenNthCalledWith(2, { categories: ['rail', 'metro'], bounds_input: next });
	expect(updateMap).toHaveBeenCalledTimes(2);
	expect(fetchSpy).not.toHaveBeenCalled();
});
