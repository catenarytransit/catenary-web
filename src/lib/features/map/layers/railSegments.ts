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

function corridorName(value: unknown, id: string): string {
	const name = typeof value === 'string' ? value.trim() : '';
	return name && name !== id ? name : 'Rail';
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
				name: consolidated ? corridorName(label, routeId) : routeIds.length > 1 ? `${label} · ${routeId}` : label,
				color: typeof p.color === 'string' && /^[0-9a-f]{6}$/i.test(p.color) ? '#' + p.color : '#515152',
				textColor: typeof p.text_color === 'string' && /^[0-9a-f]{6}$/i.test(p.text_color) ? '#' + p.text_color : '#ffffff'
			});
		}
	}
	return [...hits.values()];
}

type RailFeature = { source: string; properties?: Record<string, unknown> | null };

function routeColor(value: unknown, fallback: string) {
	return typeof value === 'string' && /^[0-9a-f]{6}$/i.test(value) ? '#' + value : fallback;
}

function railSegmentLookupKeys(features: readonly RailFeature[]): string[] {
	const keys = new Set<string>();
	for (const { properties: p } of features) {
		if (!p || p.geometry_type !== 'segment' || p.scope !== 'operator_map' ||
			p.route_type !== 2 || p.route_id || p.routes != null) continue;
		const { onestop_feed_id, chateau, group_id, segment_id } = p;
		if (typeof onestop_feed_id !== 'string' || typeof chateau !== 'string' ||
			typeof group_id !== 'string' || typeof segment_id !== 'string' ||
			!/^[0-9a-f]{64}$/i.test(segment_id)) continue;
		keys.add(JSON.stringify({ onestop_feed_id, chateau, group_id, segment_id }));
	}

	return [...keys];
}

export function needsShapeRouteLookup(features: readonly RailFeature[]): boolean {
	return railSegmentLookupKeys(features).length > 0;
}

// Cached full tiles, named lines and unprocessed shapes still work offline.
export async function resolveShapeRouteHits(
	features: readonly RailFeature[],
	signal: AbortSignal,
	request: typeof fetch = fetch
): Promise<ShapeRouteHit[]> {
	const hits = new Map<string, ShapeRouteHit>();
	for (const hit of shapeRouteHits(features)) {
		hits.set(JSON.stringify([hit.chateau, hit.routeId]), hit);
	}
	const pending = railSegmentLookupKeys(features);
	for (let i = 0; i < pending.length && !signal.aborted; i += 64) {
		try {
			const response = await request('https://birch.catenarymaps.org/rail_segment_routes', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: '[' + pending.slice(i, i + 64).join(',') + ']',
				signal
			});
			if (!response.ok) throw new Error('Rail segment lookup HTTP ' + response.status);
			const rows = await response.json();
			for (const row of rows) {
				if (!row || typeof row.chateau !== 'string' || typeof row.route_id !== 'string' || !row.route_id) continue;
				hits.set(JSON.stringify([row.chateau, row.route_id]), {
					chateau: row.chateau,
					routeId: row.route_id,
					name: corridorName(row.name, row.route_id),
					color: routeColor(row.color, '#515152'),
					textColor: routeColor(row.text_color, '#ffffff')
				});
			}
		} catch (error) {
			if (!signal.aborted) console.warn('Could not load rail routes', error);
			break;
		}
	}
	return [...hits.values()];
}
