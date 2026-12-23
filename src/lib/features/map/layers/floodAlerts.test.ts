import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FeatureCollection } from 'geojson';
import { activeFloodAlerts, alertUrl, alertFeatureUrl, floodViewportEligible, installFloodAlerts } from './floodAlerts';

describe('active flood alerts', () => {
	const onset = '2026-11-26T21:57:00-08:00';
	const ends = '2026-11-27T13:00:00-08:00';
	const data: FeatureCollection = { type: 'FeatureCollection', features: [{
		type: 'Feature', geometry: { type: 'Point', coordinates: [-118, 34] },
		properties: { prod_type: 'Coastal Flood Warning', ONSET: onset, ENDS: ends }
	}] };
	it('includes onset and excludes end, respecting offsets', () => {
		expect(activeFloodAlerts(data, Date.parse(onset) - 1).features).toHaveLength(0);
		expect(activeFloodAlerts(data, Date.parse(onset)).features).toHaveLength(1);
		expect(activeFloodAlerts(data, Date.parse(ends) - 1).features).toHaveLength(1);
		expect(activeFloodAlerts(data, Date.parse(ends)).features).toHaveLength(0);
	});
	it('rejects invalid dates and non-flood events', () => {
		for (const properties of [{ ...data.features[0].properties, ENDS: null }, { ONSET: onset, ENDS: ends, prod_type: 'Wind Warning' }]) {
			expect(activeFloodAlerts({ ...data, features: [{ ...data.features[0], properties }] }, Date.parse(onset)).features).toHaveLength(0);
		}
	});
	it('accepts lowercase ArcGIS timestamps and epoch milliseconds', () => {
		for (const properties of [
			{ prod_type: 'Coastal Flood Warning', onset, ends },
			{ prod_type: 'Coastal Flood Warning', onset: Date.parse(onset), ends: Date.parse(ends) },
			{ prod_type: 'Coastal Flood Warning', onset, ENDS: ends }
		]) {
			const collection: FeatureCollection = { ...data, features: [{ ...data.features[0], properties }] };
			expect(activeFloodAlerts(collection, Date.parse(onset) - 1).features).toHaveLength(0);
			expect(activeFloodAlerts(collection, Date.parse(onset)).features).toHaveLength(1);
			expect(activeFloodAlerts(collection, Date.parse(ends)).features).toHaveLength(0);
		}
	});
	it('accepts both URL field casings', () => {
		const url = 'https://api.weather.gov/alerts/test';
		expect(alertFeatureUrl({ url })).toBe(url);
		expect(alertFeatureUrl({ URL: url })).toBe(url);
		expect(alertFeatureUrl({ url: 'https://example.com', URL: url })).toBe(url);
		expect(alertFeatureUrl(null)).toBeNull();
	});
	it('only allows NWS alert URLs', () => {
		expect(alertUrl('https://api.weather.gov/alerts/test')).not.toBeNull();
		expect(alertUrl('https://api.weather.gov.evil.example/alerts/test')).toBeNull();
		expect(alertUrl('javascript:alert(1)')).toBeNull();
	});
});

describe('US flood alert viewport gate', () => {
	it('requires both a visible US region and the layer minimum zoom', () => {
		const california = { west: -124, south: 33, east: -117, north: 38 };
		expect(floodViewportEligible(10, california)).toBe(true);
		expect(floodViewportEligible(9.99, california)).toBe(false);
		expect(floodViewportEligible(12, { west: 2, south: 48, east: 3, north: 49 })).toBe(false);
		expect(floodViewportEligible(12, { west: 138, south: 34, east: 140, north: 36 })).toBe(false);
		expect(floodViewportEligible(12, { west: -124, south: 49.9, east: -123, north: 51 })).toBe(true);
	});

	it('handles wrapped world copies, Alaska and Hawaii', () => {
		expect(floodViewportEligible(12, { west: 238, south: 33, east: 241, north: 35 })).toBe(true);
		expect(floodViewportEligible(12, { west: 179, south: 51, east: -179, north: 54 })).toBe(true);
		expect(floodViewportEligible(12, { west: -158, south: 20, east: -157, north: 22 })).toBe(true);
	});
});

describe('flood alert request lifecycle', () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('does not fetch outside the US, aborts before parsing on exit, and resumes on return', async () => {
		vi.useFakeTimers();
		vi.stubGlobal('window', globalThis);
		const requests: Array<{ signal: AbortSignal; resolve: (response: Response) => void }> = [];
		const fetchFeed = vi.fn((_url: string, options: RequestInit) => new Promise<Response>(resolve => {
			requests.push({ signal: options.signal!, resolve });
		}));
		vi.stubGlobal('fetch', fetchFeed);
		let bounds = { west: 2, south: 48, east: 3, north: 49 };
		let zoom = 12;
		const handlers = new Map<string, () => void>();
		const sources = new Map<string, { setData: ReturnType<typeof vi.fn> }>();
		const map = {
			getZoom: () => zoom,
			getBounds: () => ({
				getWest: () => bounds.west, getSouth: () => bounds.south,
				getEast: () => bounds.east, getNorth: () => bounds.north
			}),
			loadImage: async () => ({ data: { width: 20 } }),
			hasImage: () => false, addImage: vi.fn(),
			getLayer: () => undefined, addLayer: vi.fn(),
			addSource: (id: string) => sources.set(id, { setData: vi.fn() }),
			getSource: (id: string) => sources.get(id),
			on: (event: string, handler: () => void) => handlers.set(event, handler),
			off: (event: string) => handlers.delete(event)
		};
		installFloodAlerts(map as unknown as import('maplibre-gl').Map);
		await Promise.resolve();
		await vi.advanceTimersByTimeAsync(120_000);
		expect(fetchFeed).not.toHaveBeenCalled();
		bounds = { west: -119, south: 33, east: -117, north: 35 };
		handlers.get('move')!();
		expect(fetchFeed).toHaveBeenCalledTimes(1);
		zoom = 9;
		handlers.get('move')!();
		expect(requests[0].signal.aborted).toBe(true);
		const oldJson = vi.fn();
		requests[0].resolve({ ok: true, json: oldJson } as unknown as Response);
		await Promise.resolve();
		expect(oldJson).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(120_000);
		expect(fetchFeed).toHaveBeenCalledTimes(1);
		zoom = 12;
		handlers.get('move')!();
		expect(fetchFeed).toHaveBeenCalledTimes(2);
		expect(sources.get('flood-alerts')?.setData).toHaveBeenCalledWith({ type: 'FeatureCollection', features: [] });
		handlers.get('remove')!();
		expect(requests[1].signal.aborted).toBe(true);
		expect(handlers.has('move')).toBe(false);
	});
});
