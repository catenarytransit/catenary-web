// Label eligibility is computed only when the stop source is built. MapLibre
// handles zoom changes and screen-space collisions without fetching new data.
export interface StopConnection {
	chateau_id: string;
	route_id: string;
	route: { route_type?: number };
}

interface LabelStop {
	longitude: number;
	latitude: number;
	connections?: readonly StopConnection[];
}

interface RouteIdentity {
	chateau_id: string;
	route_id: string;
}

export interface ContextStopLabelProperties {
	context_label_min_zoom: number;
	context_label_sort_key: number;
	context_label_terminal: boolean;
	context_label_terminal_end: boolean;
}

// Match the context stop layers' mode grouping.
export function contextLabelZooms(routeType: number): { min: number; full: number } {
	if (routeType === 3) return { min: 10, full: 13 };
	if (routeType >= 200 && routeType <= 209) return { min: 7, full: 13 };
	if (routeType === 2) return { min: 3, full: 10 };
	return { min: 7, full: 11 };
}

function connectionWeight(type: number | undefined): number {
	if (type === 2 || (type != null && type >= 100 && type < 200)) return 4;
	if (type === 1 || (type != null && type >= 400 && type < 500)) return 3;
	if (type === 0 || (type != null && type >= 900 && type < 1000)) return 3;
	return 1;
}

export function connectionScore(
	connections: readonly StopConnection[] = [],
	currentRoute?: RouteIdentity
): number {
	const weights = new Map<string, number>();
	for (const { chateau_id, route_id, route } of connections) {
		if (chateau_id === currentRoute?.chateau_id && route_id === currentRoute.route_id) continue;
		const key = JSON.stringify([chateau_id, route_id]);
		weights.set(key, Math.max(weights.get(key) ?? 0, connectionWeight(route.route_type)));
	}
	return [...weights.values()].reduce((sum, weight) => sum + weight, 0);
}

// Measure cumulative progress through the ordered stops in zoom-0 Mercator
// pixels (512px world). This approximates map spacing, including at high
// latitudes, and avoids treating the antimeridian as a world-spanning segment.
function projectedStop(stop: LabelStop): [number, number] | undefined {
	if (!Number.isFinite(stop.longitude) || !Number.isFinite(stop.latitude)) return;
	const latitude = (Math.max(-85.051129, Math.min(85.051129, stop.latitude)) * Math.PI) / 180;
	return [
		((((stop.longitude / 360) % 1) + 1) % 1) * 512,
		(0.5 - Math.asinh(Math.tan(latitude)) / (2 * Math.PI)) * 512
	];
}

function routePositions(stops: readonly LabelStop[]): number[] {
	let previous: [number, number] | undefined;
	let distance = 0;
	return stops.map((stop) => {
		const point = projectedStop(stop);
		if (point && previous) {
			const dx = Math.abs(point[0] - previous[0]);
			distance += Math.hypot(Math.min(dx, 512 - dx), point[1] - previous[1]);
		}
		if (point) previous = point;
		return distance;
	});
}

function lowerBound(sorted: readonly number[], value: number): number {
	let lo = 0;
	let hi = sorted.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (sorted[mid] < value) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

/**
 * At each zoom, admit the best-connected stops that are far enough along the
 * route from labels already admitted. The spacing constraint reserves room
 * for quieter sections even when one city has many more connecting routes.
 * Previously admitted stops remain eligible at every higher zoom.
 */
export function rankContextStopLabels(
	stops: readonly LabelStop[],
	routeType: number,
	currentRoute?: RouteIdentity
): ContextStopLabelProperties[] {
	const { min, full } = contextLabelZooms(routeType);
	const result = stops.map((_, index) => ({
		context_label_min_zoom: full,
		context_label_sort_key: index + stops.length,
		context_label_terminal: index === 0 || index === stops.length - 1,
		context_label_terminal_end: index > 0 && index === stops.length - 1
	}));
	if (!stops.length) return result;

	const positions = routePositions(stops);
	const selected = [positions[0], positions[positions.length - 1]];
	for (const index of new Set([0, stops.length - 1])) {
		result[index].context_label_min_zoom = min;
		result[index].context_label_sort_key = 0;
	}

	const candidates = stops
		.map((stop, index) => ({
			index,
			score: connectionScore(stop.connections, currentRoute)
		}))
		.filter(({ index }) => !result[index].context_label_terminal)
		.sort((a, b) => b.score - a.score || a.index - b.index);
	let rank = 1;
	for (let zoom = min; zoom < full; zoom++) {
		const gap = 112 / 2 ** zoom;
		for (const { index } of candidates) {
			if (result[index].context_label_min_zoom !== full) continue;
			const position = positions[index];
			const insertion = lowerBound(selected, position);
			if (
				position - (selected[insertion - 1] ?? -Infinity) < gap ||
				(selected[insertion] ?? Infinity) - position < gap
			)
				continue;
			selected.splice(insertion, 0, position);
			result[index].context_label_min_zoom = zoom;
			result[index].context_label_sort_key = rank++;
		}
	}
	// Even at full detail, let transfer hubs win remaining collisions.
	for (const { index } of candidates) {
		if (result[index].context_label_min_zoom === full)
			result[index].context_label_sort_key = rank++;
	}
	return result;
}
