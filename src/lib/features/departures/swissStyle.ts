import { booleanPointInPolygon } from '@turf/turf';
import type { FeatureCollection, Polygon, MultiPolygon } from 'geojson';

// Rounded outwards from static/switzerland.geojson, including its enclaves.
// The bounding box is only a prefilter: the polygon decides the final result.
export function inSwissBounds(lat: number | null, lng: number | null): boolean {
	return lat != null && lng != null &&
		lat >= 45.81 && lat <= 47.81 && lng >= 5.95 && lng <= 10.50;
}

export function createSwissStyleLookup(fetchGeometry: typeof fetch = (...args) => fetch(...args)) {
	let geometry: Promise<FeatureCollection<Polygon | MultiPolygon>> | undefined;
	return async (lat: number | null, lng: number | null): Promise<boolean> => {
		if (!inSwissBounds(lat, lng)) return false;
		geometry ??= fetchGeometry('/switzerland.geojson').then(async response => {
			if (!response.ok) throw new Error('Swiss geometry: HTTP ' + response.status);
			const data = await response.json();
			if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
				throw new Error('Invalid Swiss geometry');
			}
			return data as FeatureCollection<Polygon | MultiPolygon>;
		}).catch(error => {
			geometry = undefined; // Allow a later visit to retry.
			throw error;
		});
		const data = await geometry;
		return data.features.some(feature => booleanPointInPolygon([lng!, lat!], feature));
	};
}

// Share the download and parsed geometry across the two departure screens.
const lookupSwissStyle = createSwissStyleLookup();

export function createSwissStyleChecker(
	setStyle: (inside: boolean) => void,
	lookup = lookupSwissStyle
) {
	let revision = 0;
	return {
		check(lat: number | null, lng: number | null) {
			const current = ++revision;
			if (!inSwissBounds(lat, lng)) {
				setStyle(false);
				return;
			}
			void lookup(lat, lng).then(inside => {
				if (current === revision) setStyle(inside);
			}).catch(error => {
				if (current === revision) {
					setStyle(false);
					console.warn('Unable to determine Swiss departure style', error);
				}
			});
		},
		dispose() { revision++; }
	};
}
