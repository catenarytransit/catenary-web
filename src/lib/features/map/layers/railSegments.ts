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
		const consolidated = feature.source === 'railsegments' || p.geometry_type === 'segment';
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

/** Contracted geometry has no chain-wide route IDs. Resolve a tap against
 * the exact attributed segments and keep ordinary tile-based hits intact. */
export async function shapeRouteHitsAtPoint(
	features: readonly { source: string; properties?: Record<string, unknown> | null }[],
	latitude: number, longitude: number, zoom: number
): Promise<ShapeRouteHit[]> {
	const hits = shapeRouteHits(features);
	const display = features.filter(f => f.properties?.geometry_type === 'display');
	if (!display.length) return hits;
	const rail = display.some(f => Number(f.properties?.route_type) === 2);
	const local = display.some(f => [0, 1, 5, 7, 12].includes(Number(f.properties?.route_type)));
	if (!rail && !local) return hits;
	const allowed = new Set(display.map(f => JSON.stringify([f.properties?.chateau, Number(f.properties?.route_type)])));
	const params = new URLSearchParams({
		latitude: String(latitude), longitude: String(longitude), zoom: String(Math.max(4, Math.min(20, zoom))),
		bus: 'false', local_rail: String(local), intercity_rail: String(rail), other: 'false', coach: 'false'
	});
	try {
		const response = await fetch('https://birch.catenarymaps.org/routes_at_point?' + params, { signal: AbortSignal.timeout(2500) });
		if (!response.ok) throw new Error('Rail route lookup HTTP ' + response.status);
		const result: unknown = await response.json();
		if (!Array.isArray(result)) return hits;
		const seen = new Set(hits.map(h => JSON.stringify([h.chateau, h.routeId])));
		for (const row of result) {
			if (!row || typeof row.chateau !== 'string' || typeof row.route_id !== 'string' ||
				!allowed.has(JSON.stringify([row.chateau, Number(row.route_type)]))) continue;
			const key = JSON.stringify([row.chateau, row.route_id]);
			if (seen.has(key)) continue;
			seen.add(key);
			const color = typeof row.colour === 'string' && /^#?[0-9a-f]{6}$/i.test(row.colour) ? '#' + row.colour.replace(/^#/, '') : '#515152';
			const textColor = typeof row.text_color === 'string' && /^#?[0-9a-f]{6}$/i.test(row.text_color) ? '#' + row.text_color.replace(/^#/, '') : '#ffffff';
			hits.push({ chateau: row.chateau, routeId: row.route_id, name: typeof row.name === 'string' ? row.name : row.route_id, color, textColor });
		}
	} catch (error) {
		console.warn('Rail corridor route lookup failed', error);
	}
	return hits;
}
