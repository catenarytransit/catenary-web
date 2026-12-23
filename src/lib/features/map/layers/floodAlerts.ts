import type { Map, GeoJSONSource } from 'maplibre-gl';
import type { FeatureCollection, Feature, Geometry } from 'geojson';
import { pointOnFeature } from '@turf/turf';
import { darkMode } from '$lib/shared/theme/theme';

export const weatherSymbol = 'flood-alert-symbol';
const outline = 'flood-alert-outline';
const source = 'flood-alerts';
const points = 'flood-alert-points';
const icon = 'flood-alert-icon';
const url = 'https://raw.githubusercontent.com/catenarytransit/weather-alerts-mirror/main/alerts-on-screen.geojson';
const MIN_ZOOM = 10;

type ViewBounds = { west: number; south: number; east: number; north: number };

// Conservative bounds including coastal waters and separate NWS coverage regions.
// Alaska's west/east span is intentionally unwrapped across the antimeridian.
const US_ALERT_REGIONS: ViewBounds[] = [
	{ west: -126, south: 24, east: -65, north: 50 },
	{ west: 170, south: 50, east: 232, north: 72 },
	{ west: -162, south: 18, east: -154, north: 23 },
	{ west: -69, south: 17, east: -64, north: 19 },
	{ west: 143, south: 12, east: 147, north: 22 },
	{ west: -172, south: -15, east: -168, north: -10 }
];

export function floodViewportEligible(zoom: number, bounds: ViewBounds): boolean {
	if (!Number.isFinite(zoom) || zoom < MIN_ZOOM ||
		!Object.values(bounds).every(Number.isFinite) || bounds.south > bounds.north) return false;
	const east = bounds.east < bounds.west
		? bounds.east + 360 * Math.ceil((bounds.west - bounds.east) / 360)
		: bounds.east;
	return US_ALERT_REGIONS.some(region => {
		if (bounds.north < region.south || bounds.south > region.north) return false;
		// Check longitude overlap in any rendered world copy.
		const firstCopy = Math.ceil((bounds.west - region.east) / 360);
		const lastCopy = Math.floor((east - region.west) / 360);
		return firstCopy <= lastCopy;
	});
}

// ArcGIS uses lowercase fields; the archive can retain uppercase fields.
function alertTime(value: unknown): number {
	if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
	return typeof value === 'string' ? Date.parse(value) : NaN;
}

export function activeFloodAlerts(data: FeatureCollection, now = Date.now()): FeatureCollection {
	return { type: 'FeatureCollection', features: data.features.filter(({ properties, geometry }) => {
		if (!properties || !geometry || typeof properties.prod_type !== 'string' ||
			! /flood/i.test(properties.prod_type)) return false;
		const onset = alertTime(properties.onset ?? properties.ONSET);
		const ends = alertTime(properties.ends ?? properties.ENDS);
		return onset <= now && now < ends;
	}) };
}

export function alertUrl(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	try {
		const parsed = new URL(value);
		return parsed.origin === 'https://api.weather.gov' && parsed.pathname.startsWith('/alerts/') ? parsed.href : null;
	} catch { return null; }
}

export function alertFeatureUrl(properties: Feature['properties']): string | null {
	return alertUrl(properties?.url) ?? alertUrl(properties?.URL);
}

export function installFloodAlerts(map: Map) {
	let data: FeatureCollection = { type: 'FeatureCollection', features: [] };
	let disposed = false;
	let active = false;
	let ready = false;
	let request: AbortController | null = null;
	let tick: number | undefined;
	let poll: number | undefined;
	let lastActive: Feature<Geometry>[] = [];
	let dark = false;
	const unsubscribe = darkMode.subscribe(value => {
		dark = value;
		if (map.getLayer(weatherSymbol)) {
			map.setPaintProperty(weatherSymbol, 'text-color', dark ? '#ffaaaa' : '#990000');
			map.setPaintProperty(weatherSymbol, 'text-halo-color', dark ? '#202020' : '#ffffff');
		}
	});
	function render() {
		const active = activeFloodAlerts(data);
		if (active.features.length === lastActive.length && active.features.every((feature, i) => feature === lastActive[i])) return;
		lastActive = active.features;
		const markers: Feature<Geometry>[] = [];
		for (const feature of active.features) {
			try { markers.push({ ...pointOnFeature(feature), properties: feature.properties }); }
			catch (error) { console.warn('Unable to place weather alert marker', feature.id, error); }
		}
		(map.getSource(source) as GeoJSONSource | undefined)?.setData(active);
		(map.getSource(points) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: markers });
	}
	function eligible() {
		const zoom = map.getZoom();
		if (zoom < MIN_ZOOM) return false;
		const bounds = map.getBounds();
		return floodViewportEligible(zoom, {
			west: bounds.getWest(), south: bounds.getSouth(),
			east: bounds.getEast(), north: bounds.getNorth()
		});
	}
	async function refresh() {
		if (!active || request || disposed || !eligible() || !map.getSource(source)) return;
		const controller = new AbortController();
		request = controller;
		const current = () => !disposed && active && request === controller &&
			!controller.signal.aborted && eligible();
		try {
			const response = await fetch(url, { signal: controller.signal, cache: 'no-cache' });
			if (!current()) return; // Do not parse the response outside the visible region.
			if (!response.ok) throw new Error('Weather alert feed: ' + response.status);
			const next = await response.json();
			if (!current()) return;
			if (next.type !== 'FeatureCollection' || !Array.isArray(next.features)) throw new Error('Invalid alert feed');
			data = next;
			render();
		} catch (error) { if (current()) console.warn('Weather alerts unavailable', error); }
		finally { if (request === controller) request = null; }
	}
	function deactivate() {
		active = false;
		request?.abort();
		request = null;
		window.clearInterval(tick);
		window.clearInterval(poll);
		tick = poll = undefined;
		// Release both the downloaded geometry and its rendered copies.
		data = { type: 'FeatureCollection', features: [] };
		lastActive = [];
		if (!disposed) {
			(map.getSource(source) as GeoJSONSource | undefined)?.setData(data);
			(map.getSource(points) as GeoJSONSource | undefined)?.setData(data);
		}
	}
	function updateViewport() {
		if (!ready || disposed) return;
		if (!eligible()) {
			if (active) deactivate();
			return;
		}
		if (active) return;
		active = true;
		tick = window.setInterval(render, 1000);
		poll = window.setInterval(() => void refresh(), 60_000);
		void refresh();
	}
	async function setup() {
		const image = await map.loadImage('/icons/red-exclaim-circle.png');
		if (disposed) return;
		if (!map.hasImage(icon)) map.addImage(icon, image.data);
		map.addSource(source, { type: 'geojson', data });
		map.addSource(points, { type: 'geojson', data });
		map.addLayer({ id: outline, type: 'line', source, minzoom: MIN_ZOOM,
			filter: ['==', ['geometry-type'], 'Polygon'],
			paint: { 'line-color': '#dd3333', 'line-width': 2 } });
		map.addLayer({ id: weatherSymbol, type: 'symbol', source: points, minzoom: MIN_ZOOM,
			layout: { 'icon-image': icon, 'icon-size': 20 / image.data.width,
				'text-field': ['get', 'prod_type'], 'text-font': ['Arimo-Bold'],
				'text-anchor': 'left', 'text-offset': [1, 0], 'text-size': 13,
				'icon-allow-overlap': true, 'text-allow-overlap': true },
			paint: { 'text-color': dark ? '#ffaaaa' : '#990000',
				'text-halo-color': dark ? '#202020' : '#ffffff', 'text-halo-width': 1 } });
		ready = true;
		updateViewport();
	}
	map.on('move', updateViewport);
	map.on('remove', () => {
		disposed = true;
		map.off('move', updateViewport);
		deactivate();
		unsubscribe();
	});
	void setup().catch(error => { if (!disposed) console.warn('Weather alert layer unavailable', error); });
}
