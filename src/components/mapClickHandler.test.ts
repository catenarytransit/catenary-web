import { afterEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { data_stack_store, loadingRouteSignal } from '../globalstores';
import { setup_click_handler } from './mapClickHandler';
import {
	MapSelectionScreen, OsmStationMapSelector, RouteMapSelector, RouteStack,
	StackInterface, StopMapSelector, StopStack, VehicleMapSelector
} from './stackenum';

vi.mock('../globalstores', async () => {
	const { writable } = await import('svelte/store');
	return {
		data_stack_store: writable([]),
		loadingRouteSignal: writable(null),
		on_sidebar_trigger_store: writable(0)
	};
});
vi.mock('$lib/features/search/state/directionsSearch', () => ({
	dispatchDirectionsMapSelection: () => false
}));
vi.mock('$lib/features/search/state/stationHistory', () => ({
	recordOsmItemVisit: vi.fn()
}));

const corridor = {
	source: 'intercityrailshapes',
	layer: { id: 'rail' },
	properties: {
		chateau: 'sncb', onestop_feed_id: 'f-sncb', group_id: 'SNCB',
		segment_id: 'a'.repeat(64), geometry_type: 'segment',
		scope: 'operator_map', route_type: 2
	}
};
const inline = {
	...corridor, properties: { ...corridor.properties, routes: '["IC"]', route_label: 'Intercity' }
};
const stop = {
	source: 'busstops', layer: { id: 'stops' },
	properties: { chateau: 'sncb', gtfs_id: 'stop', displayname: 'Stop' },
	geometry: { type: 'Point', coordinates: [4, 50] }
};
const station = {
	source: 'osmstations', layer: { id: 'station' },
	properties: { osm_id: '123', station_type: 'station', name: 'Station', mode_type: 'rail' },
	geometry: { type: 'Point', coordinates: [4, 50] }
};
const vehicle = {
	source: 'intercityrail', layer: { id: 'vehicle' },
	properties: { chateau: 'sncb', vehicleIdLabel: '123', trip_id: 'trip', routeId: 'IC' }
};

function mapClicks(initialFeatures: unknown[]) {
	let features = initialFeatures;
	let handler: (event: unknown) => Promise<void>;
	const open = vi.fn();
	const map = {
		on: (event: string, callback: typeof handler) => { if (event === 'click') handler = callback; },
		getStyle: () => ({ layers: [] }),
		getZoom: () => 8,
		getLayer: () => undefined,
		queryRenderedFeatures: () => features
	};
	setup_click_handler(map as unknown as Parameters<typeof setup_click_handler>[0], {}, open);
	return {
		open,
		click: (hits = features) => {
			features = hits;
			return handler({ point: { x: 0, y: 0 }, lngLat: { lng: 4, lat: 50 } });
		}
	};
}

function deferredFetch() {
	let resolve!: (response: Response) => void;
	const response = new Promise<Response>(done => { resolve = done; });
	const request = vi.fn(() => response);
	vi.stubGlobal('fetch', request);
	return { request, resolve };
}

afterEach(() => {
	data_stack_store.set([]);
	loadingRouteSignal.set(null);
	vi.unstubAllGlobals();
});

describe('progressive map selection', () => {
	it('shows vehicles, stations and stops before route memberships resolve', async () => {
		const { resolve, request } = deferredFetch();
		const { click, open } = mapClicks([corridor, inline, stop, station, vehicle]);
		const completion = click();
		const entry = get(data_stack_store)[0];
		expect(entry.data).toBeInstanceOf(MapSelectionScreen);
		const selection = entry.data as MapSelectionScreen;
		expect(selection.arrayofoptions.map(option => option.data.constructor)).toEqual([
			VehicleMapSelector, StopMapSelector, OsmStationMapSelector
		]);
		expect(get(selection.routeLookup).loading).toBe(true);
		expect(get(selection.routeLookup).options).toHaveLength(1);
		expect(get(loadingRouteSignal)).toBeNull();
		expect(request).toHaveBeenCalledOnce();
		expect(open).toHaveBeenCalledOnce();

		// Opening a stop while routes are pending must not be undone on completion.
		const detail = new StackInterface(new StopStack('sncb', 'stop'));
		data_stack_store.update(items => [...items, detail]);
		resolve(Response.json([{ chateau: 'sncb', route_id: 'IC', name: 'Intercity' },
			{ chateau: 'sncb', route_id: 'L', name: 'Local' }]));
		await completion;
		expect(get(selection.routeLookup).loading).toBe(false);
		expect(get(selection.routeLookup).options.map(option => (option.data as RouteMapSelector).route_id))
			.toEqual(['IC', 'L']);
		expect(get(data_stack_store)).toEqual([entry, detail]);
		expect(open).toHaveBeenCalledOnce();
	});

	it('ignores late routes from a superseded click', async () => {
		const { resolve } = deferredFetch();
		const { click } = mapClicks([corridor, stop]);
		const completion = click();
		const previous = get(data_stack_store)[0].data as MapSelectionScreen;
		await click([stop]);
		expect(get(previous.routeLookup).loading).toBe(false);
		resolve(Response.json([{ chateau: 'sncb', route_id: 'L', name: 'Local' }]));
		await completion;
		expect(get(previous.routeLookup).options).toEqual([]);
		expect(get(data_stack_store).at(-1)?.data).toBeInstanceOf(StopStack);
	});

	it('retains available selections when the corridor lookup fails', async () => {
		const { resolve } = deferredFetch();
		const { click } = mapClicks([corridor, inline, stop]);
		const completion = click();
		const selection = get(data_stack_store)[0].data as MapSelectionScreen;
		resolve(new Response(null, { status: 503 }));
		await completion;
		expect(get(selection.routeLookup).loading).toBe(false);
		expect(get(selection.routeLookup).options).toHaveLength(1);
		expect(selection.arrayofoptions[0].data).toBeInstanceOf(StopMapSelector);
	});

	it('retains direct navigation for a single inline route', async () => {
		const { request } = deferredFetch();
		const { click } = mapClicks([inline]);
		await click();
		expect(get(data_stack_store)[0].data).toBeInstanceOf(RouteStack);
		expect(request).not.toHaveBeenCalled();
	});
});
