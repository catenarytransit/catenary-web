import type maplibregl from 'maplibre-gl';

export const RAIL_DETAIL_ZOOM = 12;
export const RAIL_SEGMENT_SOURCES = ['railsegments', 'railunprocessed'] as const;
export const RAIL_CATEGORIES = ['intercityrail', 'metro', 'tram'] as const;

export function railOverviewLayerIds(id: string): string[] {
	return RAIL_SEGMENT_SOURCES.map((source) => `${id}-${source}`);
}

// Keep the original paint/layout/filter rules and draw only one zoom band.
export function railShapeVariants(layer: maplibregl.LayerSpecification): maplibregl.LayerSpecification[] {
	if (!('source' in layer) || !['intercityrailshapes', 'localcityrailshapes'].includes(String(layer.source))) {
		return [layer];
	}
	return [
		{ ...layer, minzoom: RAIL_DETAIL_ZOOM },
		...RAIL_SEGMENT_SOURCES.map((source) => ({
			...layer,
			id: `${layer.id}-${source}`,
			source,
			maxzoom: RAIL_DETAIL_ZOOM
		}))
	];
}

export function railShapeZoomRanges(minZoom: number) {
	return {
		detail: [Math.max(minZoom, RAIL_DETAIL_ZOOM), 24] as const,
		overview: [Math.min(minZoom, RAIL_DETAIL_ZOOM), RAIL_DETAIL_ZOOM] as const,
		overviewVisible: minZoom < RAIL_DETAIL_ZOOM
	};
}

export interface ShapeRouteHit {
	chateau: string;
	routeId: string;
	name: string;
	color: string;
	textColor: string;
}

// PostGIS arrays may arrive as PostgreSQL array strings. Handle quoting and
// escapes instead of splitting on commas (GTFS IDs can contain commas).
export function parseShapeRoutes(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && v.length > 0);
	if (typeof value !== 'string') return [];
	if (value.startsWith('[')) {
		try { return parseShapeRoutes(JSON.parse(value)); } catch { return []; }
	}
	if (!value.startsWith('{') || !value.endsWith('}')) return [];
	const result: string[] = [];
	let field = '', quoted = false, escaped = false, wasQuoted = false;
	const push = () => {
		if (field && (wasQuoted || field !== 'NULL')) result.push(field);
		field = '';
		wasQuoted = false;
	};
	for (const c of value.slice(1, -1)) {
		if (escaped) { field += c; escaped = false; }
		else if (c === '\\') escaped = true;
		else if (c === '"') { quoted = !quoted; wasQuoted = true; }
		else if (c === ',' && !quoted) push();
		else field += c;
	}
	if (quoted || escaped) return [];
	push();
	return result;
}

export function shapeRouteHits(features: readonly { source: string; properties?: Record<string, unknown> | null }[]): ShapeRouteHit[] {
	const hits = new Map<string, ShapeRouteHit>();
	for (const feature of features) {
		const p = feature.properties;
		if (!p || typeof p.chateau !== 'string' || !p.chateau) continue;
		const consolidated = feature.source === 'railsegments';
		const routeIds = consolidated && typeof p.route_id === 'string' && p.route_id
			? [p.route_id] : parseShapeRoutes(p.routes);
		for (const routeId of routeIds) {
			const key = JSON.stringify([p.chateau, routeId]);
			if (hits.has(key)) continue;
			const label = typeof p.route_label === 'string' && p.route_label ? p.route_label : routeId;
			hits.set(key, {
				chateau: p.chateau,
				routeId,
				// Operator segments have a shared label, so distinguish choices by ID.
				name: routeIds.length > 1 ? `${label} · ${routeId}` : label,
				color: typeof p.color === 'string' && /^[0-9a-f]{6}$/i.test(p.color) ? '#' + p.color : '#515152',
				textColor: typeof p.text_color === 'string' && /^[0-9a-f]{6}$/i.test(p.text_color) ? '#' + p.text_color : '#ffffff'
			});
		}
	}
	return [...hits.values()];
}
