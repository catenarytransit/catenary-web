import type { Map, GeoJSONSource } from 'maplibre-gl';
import { shouldRequestLocalRail } from './localRailZoom';
import { spruce_trajectory_data, subscribeTrajectories, unsubscribeTrajectories, pruneTrajectories } from '../spruce_websocket';
import { getTrajectoryTimes, TRAJECTORY_GRACE_MS, TRAJECTORY_PRUNE_INTERVAL_MS } from '../trajectory_lifecycle';
import type { AspenisedTrajectory, TrajectoryDataByChateau } from '$lib/types/backend/spruce';
import { determineDarkModeToBool } from './determineDarkModeToBool';
import { getContrastColours } from './processVehicleFeature';

let lastTrajectorySubTime = 0;
let lastTrajectorySubParams = '';
let interpolationInterval: any = null;
let wsUnsubscribe: (() => void) | null = null;
let activeTrajectoriesData: TrajectoryDataByChateau = {};
let managedMap: Map | null = null;
let lastPruneTime = 0;
const trajectorySources = ['trajectory_buses', 'trajectory_localrail', 'trajectory_intercityrail', 'trajectory_other'] as const;
let pendingSourceData: Record<string, any> = {};
let sourceHasFeatures: Record<string, boolean> = {};
let trajectorySourceDebugged = new Set<string>();
let missingTrajectorySources = new Set<string>();

type PreparedTrajectorySegment = {
	length: number;
	start: number[];
	end: number[];
};

type PreparedTrajectory = {
	coordinates: number[][];
	segments: PreparedTrajectorySegment[];
	totalLength: number;
	departure: number;
	arrival: number;
};

const preparedTrajectoryCache = new WeakMap<
	object,
	{ segmentsRef: unknown; stopsRef: unknown; value: PreparedTrajectory | null }
>();

// Calculate bearing in degrees from [lon1, lat1] to [lon2, lat2]
function calculateBearing(lon1: number, lat1: number, lon2: number, lat2: number): number {
	const dLon = ((lon2 - lon1) * Math.PI) / 180;
	const lat1Rad = (lat1 * Math.PI) / 180;
	const lat2Rad = (lat2 * Math.PI) / 180;

	const y = Math.sin(dLon) * Math.cos(lat2Rad);
	const x =
		Math.cos(lat1Rad) * Math.sin(lat2Rad) -
		Math.sin(lat1Rad) * Math.cos(lat2Rad) * Math.cos(dLon);

	const brng = Math.atan2(y, x);
	return ((brng * 180) / Math.PI + 360) % 360;
}

function prepareTrajectory(traj: AspenisedTrajectory): PreparedTrajectory | null {
	if (!traj || typeof traj !== 'object' || !Array.isArray(traj.segments) || !Array.isArray(traj.stops)) {
		return null;
	}

	const cached = preparedTrajectoryCache.get(traj);
	if (cached && cached.segmentsRef === traj.segments && cached.stopsRef === traj.stops) {
		return cached.value;
	}

	const coordinates: number[][] = [];
	for (const segment of traj.segments) {
		if (!Array.isArray(segment?.coordinates)) continue;
		for (const coordinate of segment.coordinates) {
			if (Array.isArray(coordinate) && coordinate.length >= 2) coordinates.push(coordinate);
		}
	}

	const times = getTrajectoryTimes(traj);
	const departure = times?.departure ?? NaN;
	const arrival = times?.arrival ?? NaN;
	let value: PreparedTrajectory | null = null;

	if (coordinates.length > 0 && Number.isFinite(departure) && Number.isFinite(arrival) && arrival > departure) {
		const segments: PreparedTrajectorySegment[] = [];
		let totalLength = 0;

		for (let i = 0; i < coordinates.length - 1; i++) {
			const start = coordinates[i];
			const end = coordinates[i + 1];
			const dx = end[0] - start[0];
			const dy = end[1] - start[1];
			const length = Math.sqrt(dx * dx + dy * dy);
			segments.push({ length, start, end });
			totalLength += length;
		}

		value = { coordinates, segments, totalLength, departure, arrival };
	}

	preparedTrajectoryCache.set(traj, {
		segmentsRef: traj.segments,
		stopsRef: traj.stops,
		value
	});
	return value;
}

// Interpolate coordinates and calculate bearing along a precomputed path.
function interpolatePositionAndBearing(prepared: PreparedTrajectory, progress: number) {
	const { coordinates, segments, totalLength } = prepared;
	if (coordinates.length === 1 || totalLength === 0 || segments.length === 0) {
		return { coords: coordinates[0], bearing: 0 };
	}

	const targetLength = progress * totalLength;
	let accumulatedLength = 0;

	for (const segment of segments) {
		if (accumulatedLength + segment.length >= targetLength) {
			const segmentProgress =
				segment.length > 0 ? (targetLength - accumulatedLength) / segment.length : 0;
			const lon = segment.start[0] + segmentProgress * (segment.end[0] - segment.start[0]);
			const lat = segment.start[1] + segmentProgress * (segment.end[1] - segment.start[1]);
			const bearing = calculateBearing(segment.start[0], segment.start[1], segment.end[0], segment.end[1]);
			return { coords: [lon, lat], bearing };
		}
		accumulatedLength += segment.length;
	}

	const lastSegment = segments[segments.length - 1];
	const bearing = calculateBearing(lastSegment.start[0], lastSegment.start[1], lastSegment.end[0], lastSegment.end[1]);
	return { coords: coordinates[coordinates.length - 1], bearing };
}

export function fetch_trajectories(layersettings: Record<string, any>, map: Map) {
	if (!map) return;
	const zoom = Math.round(map.getZoom());
	const bounds = map.getBounds();
	if (!bounds || typeof bounds.getWest !== 'function') {
		console.warn('[DEBUGTrajectories] Map bounds not available yet in fetch_trajectories');
		return;
	}
	const west = bounds.getWest();
	const south = bounds.getSouth();
	const east = bounds.getEast();
	const north = bounds.getNorth();
	if (isNaN(west) || isNaN(south) || isNaN(east) || isNaN(north)) {
		console.warn('[DEBUGTrajectories] Map bounds contain NaN values in fetch_trajectories');
		return;
	}
	const bbox = [west, south, east, north];

	const modes: string[] = [];

	// Don't fetch buses until zoom level >= 9 (follow minzoom 9 from addLiveDots)
	if (layersettings.bus?.visible && zoom >= 9) {
		modes.push('bus', 'trolleybus');
	}
	if (layersettings.intercityrail?.visible && zoom >= 3) {
		modes.push('rail');
	}
	if (layersettings.localrail?.visible && shouldRequestLocalRail(map.getZoom())) {
		modes.push('tram', 'subway', 'metro', 'funicular');
	}
	if (layersettings.other?.visible && zoom >= 3) {
		modes.push('ferry', 'cable_car', 'gondola', 'monorail');
	}

	if (modes.length === 0) {
		if (lastTrajectorySubParams !== '') {
			unsubscribeTrajectories();
			lastTrajectorySubParams = '';
		}
		return;
	}

	const params = {
		bbox,
		zoom,
		modes,
		client_reference: 'trajectories_layer'
	};

	const paramsStr = JSON.stringify(params);
	const now = Date.now();

	// Throttle sends to either when viewport/zoom/modes change, or every 15 seconds
	if (paramsStr !== lastTrajectorySubParams || now - lastTrajectorySubTime > 15000) {
		subscribeTrajectories(params);
		lastTrajectorySubParams = paramsStr;
		lastTrajectorySubTime = now;
	}
}

function clearTrajectorySources(map: Map): void {
	pendingSourceData = {};
	for (const sourceName of trajectorySources) {
		const source = map.getSource(sourceName) as GeoJSONSource | undefined;
		if (source && sourceHasFeatures[sourceName]) {
			source.setData({ type: 'FeatureCollection', features: [] });
		}
	}
	sourceHasFeatures = {};
}

export function startTrajectoryManager(map: Map) {
	// Stop existing instances if any
	stopTrajectoryManager();
	managedMap = map;

	// Subscribe to spruce trajectory websocket updates
	wsUnsubscribe = spruce_trajectory_data.subscribe((data) => {
		console.log('[DEBUGTrajectories] Received spruce_trajectory_data msg:', Object.keys(data).length, 'chateaus');
		if (data) {
			activeTrajectoriesData = data;
			if (Object.keys(data).length === 0) clearTrajectorySources(map);
		}
	});

	// Run interpolation update loop every 0.5 second (500ms)
	interpolationInterval = setInterval(() => {
		if (!map) return;

		const now = Date.now();
		if (now - lastPruneTime >= TRAJECTORY_PRUNE_INTERVAL_MS || now < lastPruneTime) {
			lastPruneTime = now;
			pruneTrajectories(now);
		}
		const darkMode = determineDarkModeToBool();

		const busesFeatures: any[] = [];
		const localrailFeatures: any[] = [];
		const intercityrailFeatures: any[] = [];
		const otherFeatures: any[] = [];

		for (const chateau in activeTrajectoriesData) {
			const activeTrajectories = activeTrajectoriesData[chateau].content;
			const clientNow = now;

			for (const wrapper of activeTrajectories) {
				const traj = wrapper.content;
				if (!traj || !traj.stops || traj.stops.length === 0 || !traj.segments || traj.segments.length === 0) {
					continue;
				}

				const times = getTrajectoryTimes(traj);
				if (!times) continue;
				const { departure, arrival } = times;

				// Future and expired trips must not allocate prepared geometry.
				if (clientNow < departure - TRAJECTORY_GRACE_MS || clientNow > arrival + TRAJECTORY_GRACE_MS) {
					continue;
				}
				const prepared = prepareTrajectory(traj);
				if (!prepared) continue;

				// Clamp progress to [0, 1]
				const progress = Math.max(0, Math.min(1, (clientNow - departure) / (arrival - departure)));
				const interpolationResult = interpolatePositionAndBearing(prepared, progress);
				if (!interpolationResult) continue;

				const { coords, bearing } = interpolationResult;
				const tripId = traj.trip_id || '';
				const uniqueTripId = traj.unique_trip_id || tripId;
				const displayName = traj.route_short_name || traj.display_name || '';

				const rawColor = traj.color || '#aaaaaa';
				const { contrastdarkmode, contrastdarkmodebearing, contrastlightmode } = getContrastColours(
					rawColor,
					darkMode
				);

				let routeType = 3; // Default to bus
				if (traj.route_type !== undefined) {
					routeType = traj.route_type;
				} else {
					switch (traj.mode) {
						case 'tram':
						case 'cable_car':
						case 'funicular':
							routeType = 0;
							break;
						case 'subway':
						case 'metro':
							routeType = 1;
							break;
						case 'rail':
							routeType = 2;
							break;
						case 'bus':
						case 'trolleybus':
							routeType = 3;
							break;
						case 'ferry':
							routeType = 4;
							break;
						default:
							routeType = 3;
							break;
					}
				}

				const feature = {
					type: 'Feature' as const,
					id: `trajectory_${uniqueTripId}`,
					properties: {
						color: rawColor,
						chateau: traj.chateau_id || '',
						route_type: routeType,
						tripIdLabel: traj.trip_short_name || displayName,
						bearing: bearing,
						has_bearing: true,
						maptag: displayName,
						trip_short_name: traj.trip_short_name || displayName,
						route_short_name: traj.route_short_name || displayName,
						route_long_name: traj.route_long_name || '',
						contrastdarkmode: contrastdarkmode,
						contrastdarkmodebearing: contrastdarkmodebearing,
						contrastlightmode: contrastlightmode,
						routeId: traj.route_id || '',
						headsign: traj.stops[traj.stops.length - 1].name || '',
						timestamp: now,
						text_color: traj.text_color || '#ffffff',
						trip_id: tripId,
						start_time: null,
						start_date: null,
						crowd_symbol: '',
						occupancy_status: '',
						delay_label: '',
						delay: 0
					},
					geometry: {
						type: 'Point' as const,
						coordinates: coords
					}
				};

				// Group features into corresponding map sources
				if (
					routeType === 3 ||
					routeType === 11 ||
					routeType === 800 ||
					(routeType >= 200 && routeType <= 209) ||
					(routeType >= 700 && routeType <= 799)
				) {
					busesFeatures.push(feature);
				} else if (routeType === 0 || routeType === 1 || routeType === 5 || routeType === 7) {
					localrailFeatures.push(feature);
				} else if (routeType === 2) {
					intercityrailFeatures.push(feature);
				} else {
					otherFeatures.push(feature);
				}
			}
		}

		// Update map GeoJSON sources
		const updateSource = (sourceName: string, features: any[]) => {
			const hasFeatures = features.length > 0;

			// Skip repeated empty updates, but clear a source once after it had features.
			if (!hasFeatures && sourceHasFeatures[sourceName] !== true) {
				return;
			}

			let source = map.getSource(sourceName) as GeoJSONSource | undefined;

			if (!source && map.isStyleLoaded()) {
				console.warn('[DEBUGTrajectories] trajectory source missing; recreating', sourceName);
				map.addSource(sourceName, {
					type: 'geojson',
					data: { type: 'FeatureCollection', features: [] }
				});
				source = map.getSource(sourceName) as GeoJSONSource | undefined;
			}

			if (source) {
				missingTrajectorySources.delete(sourceName);
				if (!trajectorySourceDebugged.has(sourceName)) {
					const attachedLayers = (map.getStyle().layers ?? [])
						.filter((layer: any) => layer.source === sourceName)
						.map((layer: any) => ({
							id: layer.id,
							visibility: layer.layout?.visibility ?? 'visible',
							minzoom: layer.minzoom ?? null,
							maxzoom: layer.maxzoom ?? null
						}));
					console.info('[DEBUGTrajectories] MapLibre trajectory source active', {
						sourceName,
						featureCount: features.length,
						attachedLayers
					});
					trajectorySourceDebugged.add(sourceName);
				}
				source.setData({
					type: 'FeatureCollection',
					features
				});
				if (features.length > 0) {
					console.debug('[DEBUGTrajectories] setData complete', {
						sourceName,
						featureCount: features.length
					});
				}
				delete pendingSourceData[sourceName];
			} else {
				if (!missingTrajectorySources.has(sourceName)) {
					console.error('[DEBUGTrajectories] MapLibre trajectory source still missing', {
						sourceName,
						styleLoaded: map.isStyleLoaded(),
						featureCount: features.length
					});
					missingTrajectorySources.add(sourceName);
				}
				pendingSourceData[sourceName] = {
					type: 'FeatureCollection',
					features
				};
			}

			sourceHasFeatures[sourceName] = hasFeatures;
		};

		updateSource('trajectory_buses', busesFeatures);
		updateSource('trajectory_localrail', localrailFeatures);
		updateSource('trajectory_intercityrail', intercityrailFeatures);
		updateSource('trajectory_other', otherFeatures);
	}, 500);
}

export function stopTrajectoryManager() {
	if (interpolationInterval) {
		clearInterval(interpolationInterval);
		interpolationInterval = null;
	}
	if (wsUnsubscribe) {
		wsUnsubscribe();
		wsUnsubscribe = null;
	}
	unsubscribeTrajectories();
	if (managedMap) clearTrajectorySources(managedMap);
	managedMap = null;
	activeTrajectoriesData = {};
	lastTrajectorySubParams = '';
	lastTrajectorySubTime = 0;
	lastPruneTime = 0;
	pendingSourceData = {};
	sourceHasFeatures = {};
	trajectorySourceDebugged.clear();
	missingTrajectorySources.clear();
}

export function applyPendingSourceData(map: Map) {
	for (const sourceName in pendingSourceData) {
		const source = map.getSource(sourceName) as GeoJSONSource;
		if (source) {
			console.log(`[DEBUGTrajectories] Applying pending data for ${sourceName}`);
			source.setData(pendingSourceData[sourceName]);
			delete pendingSourceData[sourceName];
		}
	}
}
