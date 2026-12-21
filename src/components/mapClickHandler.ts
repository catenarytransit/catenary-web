import { needsShapeRouteLookup, resolveShapeRouteHits, shapeRouteHits, type ShapeRouteHit } from '$lib/features/map/layers/railSegments';
import { evacuationDetails, evacuationLabelSources, type EvacuationSource } from '$lib/features/map/layers/evacuationDetails';
import { alertFeatureUrl, weatherSymbol } from '$lib/features/map/layers/floodAlerts';
import * as maplibregl from 'maplibre-gl';
import { get } from 'svelte/store';
import { data_stack_store, loadingRouteSignal, on_sidebar_trigger_store } from '../globalstores';
import { decodeOpenMapTilesPoiId } from '$lib/features/osm/osmPoiId';
import { recordOsmItemVisit } from '$lib/features/search/state/stationHistory';
import { dispatchDirectionsMapSelection, type DirectionsLocation } from '$lib/features/search/state/directionsSearch';
import {
	WeatherAlertStack,
	EvacuationStack,
	MapSelectionScreen,
	StackInterface,
	MapSelectionOption,
	SingleTrip,
	VehicleMapSelector,
	RouteStack,
	StopStack,
	RouteMapSelector,
	StopMapSelector,
	OsmStationMapSelector,
	VehicleSelectedStack,
	OsmStationStack,
	OsmSearchResultStack
} from './stackenum';

export function setup_click_handler(
	map: maplibregl.Map,
	layerspercategory: Record<string, any>,
	setSidebarOpen: () => void
) {
	// Precompute interactive layers array
	let activeClick: AbortController | undefined;
	map.on('remove', () => activeClick?.abort());
	map.on('click', async (e) => {
		activeClick?.abort();
		const click = new AbortController();
		activeClick = click;
		console.log('click');
		var interactiveLayers = Object.values(layerspercategory)
			.flatMap((category) => Object.values(category))
			.filter(Boolean);


		// Query only layers that are actually rendered. POIs come from the base map
		// style rather than the transit layers installed by setupMap.
		const styleLayers = map.getStyle()?.layers ?? [];
		const zoom = map.getZoom();
		const poiLayers = styleLayers.filter((layer) =>
			layer.source === 'openmaptiles' &&
			(layer as { 'source-layer'?: string })['source-layer'] === 'poi' &&
			(layer.minzoom == null || zoom >= layer.minzoom) &&
			(layer.maxzoom == null || zoom < layer.maxzoom) &&
			map.getLayoutProperty(layer.id, 'visibility') !== 'none'
		).map((layer) => layer.id);
		interactiveLayers.push(...poiLayers, ...Object.keys(evacuationLabelSources));
		// The trajectory layer names differ between modes; use source IDs, not
		// hard-coded layer names, so all actively drawn vehicles are clickable.
		interactiveLayers.push(...styleLayers.filter((layer) =>
			typeof layer.source === 'string' &&
			(layer.source.startsWith('trajectory_') || layer.source === 'livedots_context')
		).map((layer) => layer.id));

		interactiveLayers.push(
			'ferryshapes',
			'trajectory_bus',
			'trajectory_intercityrail',
			'trajectory_metro',
			'trajectory_tram',
			'trajectory_other'
		);

		let current_layers = map.getStyle().layers;


		// Filter missing and hidden layers before the hit test. A nonexistent
		// layer throws and used to prevent every other selection from working.
		interactiveLayers = [...new Set(interactiveLayers)]
			.filter((id): id is string => typeof id === 'string' && !!map.getLayer(id))
			.filter((id) => map.getLayoutProperty(id, 'visibility') !== 'none');

		for (const layer of current_layers) {
			if (layer.source == 'stops_context') {
				interactiveLayers.push(layer.id);
				console.log('push', layer.id);
			}
		}

		const clickBbox: [maplibregl.PointLike, maplibregl.PointLike] = [
			[e.point.x - 5, e.point.y - 5],
			[e.point.x + 5, e.point.y + 5]
		];

		try {
			const selectedFeatures = map.queryRenderedFeatures(clickBbox, { layers: interactiveLayers });

			// When a trip planner endpoint field is active, consume the map click as
			// that field's location. Prefer an OSM station or POI under the pointer;
			// use the clicked map coordinate when no OSM place was hit.
			const osmStation = selectedFeatures.find((feature: any) =>
				(feature.source === 'osmstations' || feature.source === 'osmstationsranked') &&
				typeof feature.properties?.name === 'string' &&
				feature.properties.name.trim() &&
				feature.geometry?.type === 'Point' &&
				Array.isArray(feature.geometry.coordinates)
			);
			const osmPoi = selectedFeatures.find((feature: any) =>
				feature.source === 'openmaptiles' &&
				feature.sourceLayer === 'poi' &&
				decodeOpenMapTilesPoiId(feature.id ?? feature.properties?.id) !== null &&
				typeof (feature.properties?.name || feature.properties?.name_en) === 'string' &&
				(feature.properties?.name || feature.properties?.name_en).trim()
			);
			const gtfsStop = selectedFeatures.find((feature: any) =>
				['busstops', 'coachstops', 'railstops', 'otherstops', 'stops_context'].includes(feature.source) &&
				typeof (feature.properties?.displayname || feature.properties?.label || feature.properties?.name) === 'string' &&
				(feature.properties?.displayname || feature.properties?.label || feature.properties?.name).trim() &&
				feature.geometry?.type === 'Point' &&
				Array.isArray(feature.geometry.coordinates) &&
				feature.geometry.coordinates.length >= 2
			);
			const osmPlace = osmStation || osmPoi;
			const location: DirectionsLocation = osmPlace
				? (() => {
					const coordinates = osmPlace.geometry?.type === 'Point'
						? osmPlace.geometry.coordinates as number[]
						: [e.lngLat.lng, e.lngLat.lat];
					const osmId = osmPlace.properties?.osm_id ??
						decodeOpenMapTilesPoiId(osmPlace.id ?? osmPlace.properties?.id)?.osmId;
					return {
						key: 'map:osm:' + String(osmId ?? coordinates[1] + ',' + coordinates[0]),
						kind: osmStation ? 'station' : 'place',
						name: String(osmPlace.properties?.name || osmPlace.properties?.name_en).trim(),
						address: String(osmPlace.properties?.address || ''),
						lat: coordinates[1],
						lon: coordinates[0]
					};
				})()
				: gtfsStop
					? (() => {
						const coordinates = gtfsStop.geometry.coordinates as number[];
						const stopId = gtfsStop.properties?.gtfs_id ??
							gtfsStop.properties?.stop_id ?? gtfsStop.id ??
							coordinates[1] + ',' + coordinates[0];
						return {
							key: 'map:gtfs:' + gtfsStop.source + ':' + String(stopId),
							kind: 'stop',
							name: String(gtfsStop.properties?.displayname || gtfsStop.properties?.label || gtfsStop.properties?.name).trim(),
							address: String(gtfsStop.properties?.stop_code || gtfsStop.properties?.code || ''),
							lat: coordinates[1],
							lon: coordinates[0]
						};
					})()
					: {
						key: 'map:coordinate:' + e.lngLat.lat + ',' + e.lngLat.lng,
						kind: 'place',
						name: 'Dropped pin',
						address: '',
						lat: e.lngLat.lat,
						lon: e.lngLat.lng
					};
			if (dispatchDirectionsMapSelection(location)) return;

			const evacuation = selectedFeatures.find((feature) =>
				Object.prototype.hasOwnProperty.call(evacuationLabelSources, feature.layer.id) &&
				evacuationLabelSources[feature.layer.id as keyof typeof evacuationLabelSources] === feature.source
			);
			if (evacuation) {
				const details = evacuationDetails(evacuation.source as EvacuationSource, evacuation.properties ?? {});
				data_stack_store.update(items => [...items, new StackInterface(new EvacuationStack(details), true)].slice(-25));
				on_sidebar_trigger_store.update(x => x + 1);
				setSidebarOpen();
				return;
			}

			if (map.getZoom() >= 10 && map.getLayer(weatherSymbol)) {
				const alert = map.queryRenderedFeatures(clickBbox, { layers: [weatherSymbol] })[0];
				const url = alertFeatureUrl(alert?.properties ?? null);
				if (url) {
					data_stack_store.update(items => [...items, new StackInterface(new WeatherAlertStack(url, String(alert.properties.prod_type)), true)].slice(-25));
					on_sidebar_trigger_store.update(x => x + 1);
					setSidebarOpen();
					return;
				}
			}

			const selected_vehicles_raw = selectedFeatures.filter(
				(x: Record<string, any>) =>
					x.source === 'buses' ||
					x.source === 'coach' ||
					x.source === 'localrail' ||
					x.source === 'intercityrail' ||
					x.source === 'other' ||
					x.source === 'livedots_context' ||
					x.source === 'trajectory_buses' ||
					x.source === 'trajectory_localrail' ||
					x.source === 'trajectory_intercityrail' ||
					x.source === 'trajectory_other'
			);

			const selected_vehicles_key_unique = new Set();

			const selected_vehicles: MapSelectionOption[] = selected_vehicles_raw
				.map((x: any) => {
					const key = (x.properties.vehicleIdLabel || x.properties.trip_id || x.id) +
						':' + x.properties.chateau;

					if (selected_vehicles_key_unique.has(key)) {
						return null;
					}

					selected_vehicles_key_unique.add(key);

					return new MapSelectionOption(
						new VehicleMapSelector(
							x.properties.chateau,
							x.properties.vehicleIdLabel || x.properties.trip_id || String(x.id ?? ''),
							x.properties.routeId,
							x.properties.headsign,
							x.properties.trip_short_name || x.properties.tripIdLabel,
							x.properties.color,
							x.properties.route_short_name,
							x.properties.route_long_name,
							x.properties.routeType ?? x.properties.route_type,
							x.properties.trip_short_name,
							x.properties.text_color,
							x.properties.rt_id,
							x.properties.trip_id,
							x.properties.start_time,
							x.properties.start_date
						)
					);
				})
				.filter((x: MapSelectionOption | null) => x != null);

			const selected_routes_raw = selectedFeatures.filter(
				(x: any) =>
					x.source === 'busshapes' ||
					x.source === 'coachshapes' ||
					x.source === 'localcityrailshapes' ||
					x.source === 'intercityrailshapes' ||
					x.source == 'othershapes' ||
					x.layer.id === 'ferryshapes'
			);

			const selected_stops_raw = selectedFeatures.filter(
				(x: any) =>
					x.source === 'busstops' ||
					x.source === 'coachstops' ||
					x.source === 'railstops' ||
					x.source === 'otherstops'
			);

			const context_stop_raw = selectedFeatures.filter((x: any) => x.source === 'stops_context');

			const selected_stops_key_unique = new Set();

			const selected_stops_obj = {};

			let children_stop_keys: Record<string, []> = {};

			selected_stops_raw.forEach((x: any) => {
				const key = x.properties.chateau + x.properties.gtfs_id;

				selected_stops_obj[key] = x;

				let children_ids_str = x.properties.children_ids;

				if (children_ids_str) {
					if (children_stop_keys[x.properties.chateau] == undefined) {
						children_stop_keys[x.properties.chateau] = [];
					}

					let split_array = children_ids_str.replace('{', '').replace('}', '').split(',');

					children_stop_keys[x.properties.chateau].push(...split_array);
				}
			});

			console.log('selected stops obj', selected_stops_obj);

			var selected_stops_edited = selected_stops_raw.filter((x) => {
				if (x.properties.parent_station) {
					let key_of_parent_station = x.properties.chateau + x.properties.parent_station;

					if (selected_stops_key_unique.has(key_of_parent_station)) {
						return false;
					}

					if (children_stop_keys[x.properties.chateau]) {
						if (children_stop_keys[x.properties.chateau].includes(x.properties.gtfs_id)) {
							return false;
						}
					}
				}

				return true;
			});

			console.log('selected_stops_edited', selected_stops_edited);

			let selected_stops = selected_stops_edited
				.map((x: any) => {
					const key = x.properties.chateau + x.properties.gtfs_id;

					if (selected_stops_key_unique.has(key)) {
						return null;
					}
					selected_stops_key_unique.add(key);

					return new MapSelectionOption(
						new StopMapSelector(
							x.properties.chateau,
							x.properties.gtfs_id,
							x.properties.displayname
						)
					);
				})
				.filter((x: MapSelectionOption | null) => x != null);

			console.log('selected_stops', selected_stops);

			selected_stops.push(
				...context_stop_raw
					.map((x: any) => {
						const key = x.properties.chateau + x.properties.stop_id;

						if (selected_stops_key_unique.has(key)) {
							return null;
						}

						selected_stops_key_unique.add(key);

						return new MapSelectionOption(
							new StopMapSelector(x.properties.chateau, x.properties.stop_id, x.properties.label)
						);
					})
					.filter((x: MapSelectionOption | null) => x != null)
			);

			// OSM Stations (excluding platforms - only station_type === 'station')
			const selected_osm_stations_raw = selectedFeatures.filter(
				(x: any) =>
					(x.source === 'osmstations' || x.source === 'osmstationsranked') &&
					(
						(x.properties.station_type === 'station' ||
							x.properties.station_type === 'tram_stop' ||
							x.properties.station_type === 'halt') ||
						((x.properties.parent_osm_id === null || x.properties.parent_osm_id === undefined) && !(
							(typeof x.properties.ref == "string") || (typeof x.properties.local_ref == "string")
						))
					)
			);

			console.log('osmstations', selectedFeatures.filter((x: any) => x.source === 'osmstations' || x.source === 'osmstationsranked'));
			console.log("selected osm stations raw", selected_osm_stations_raw);

			const selected_osm_stations_key_unique = new Set();

			const selected_osm_stations = selected_osm_stations_raw
				.map((x: any) => {
					const key = x.properties.osm_id;

					if (selected_osm_stations_key_unique.has(key)) {
						return null;
					}
					selected_osm_stations_key_unique.add(key);

					// Extract lat/lon from point geometry
					const coords = x.geometry?.coordinates;
					const lon = coords?.[0] ?? null;
					const lat = coords?.[1] ?? null;

					return new MapSelectionOption(
						new OsmStationMapSelector(
							x.properties.osm_id,
							x.properties.name,
							x.properties.mode_type,
							lat,
							lon
						)
					);
				})
				.filter((x: MapSelectionOption | null) => x != null);

			const nonRouteOptions = [...selected_vehicles, ...selected_stops, ...selected_osm_stations];
			const toRouteOptions = (hits: ShapeRouteHit[]) => hits.map((hit) =>
				new MapSelectionOption(new RouteMapSelector(
					hit.chateau, hit.routeId, hit.color, hit.name, hit.textColor
				))
			);
			const inlineRoutes = toRouteOptions(shapeRouteHits(selected_routes_raw));
			let selected_routes = inlineRoutes;

			if (needsShapeRouteLookup(selected_routes_raw)) {
				const signal = AbortSignal.any([click.signal, AbortSignal.timeout(3500)]);
				if (nonRouteOptions.length > 0) {
					// The chooser is usable immediately, even if the corridor API is slow.
					const selection = new MapSelectionScreen(nonRouteOptions);
					selection.routeLookup.set({ options: inlineRoutes, loading: true });
					data_stack_store.update(items => [...items, new StackInterface(selection)].slice(-25));
					on_sidebar_trigger_store.update(x => x + 1);
					setSidebarOpen();

					// Update only the original selection, even if the user has opened a
					// stop or vehicle in the meantime. A new map click cancels the lookup.
					const clearLoading = () => selection.routeLookup.update(state => ({
						...state, loading: false
					}));
					signal.addEventListener('abort', clearLoading, { once: true });
					try {
						const hits = await resolveShapeRouteHits(selected_routes_raw, signal);
						if (!click.signal.aborted) {
							selection.routeLookup.set({ options: toRouteOptions(hits), loading: false });
						}
					} finally {
						signal.removeEventListener('abort', clearLoading);
						clearLoading();
					}
					return;
				}

				// Route-only clicks retain direct navigation for a single resolved route.
				const timer = window.setTimeout(() => {
					if (signal.aborted) return;
					loadingRouteSignal.set(signal);
					setSidebarOpen();
				}, 120);
				const clearLoading = () => {
					window.clearTimeout(timer);
					loadingRouteSignal.update(current => current === signal ? null : current);
				};
				signal.addEventListener('abort', clearLoading, { once: true });
				const routeHits = await resolveShapeRouteHits(selected_routes_raw, signal).finally(() => {
					signal.removeEventListener('abort', clearLoading);
					clearLoading();
				});
				if (click.signal.aborted) return;
				selected_routes = toRouteOptions(routeHits);
			}

			const MapSelectionOptions = [...selected_vehicles, ...selected_routes, ...selected_stops, ...selected_osm_stations];

			// Transit/vehicle hits have priority over decorative POI symbols.
			// Only decode feature IDs originating from openmaptiles/poi.
			if (MapSelectionOptions.length === 0) {
				const poi = selectedFeatures.find((feature) =>
					feature.source === 'openmaptiles' &&
					feature.sourceLayer === 'poi' &&
					decodeOpenMapTilesPoiId(feature.id ?? feature.properties?.id) !== null
				);
				if (poi) {
					const id = decodeOpenMapTilesPoiId(poi.id ?? poi.properties?.id)!;
					const coordinates = poi.geometry.type === 'Point'
						? poi.geometry.coordinates as number[]
						: [e.lngLat.lng, e.lngLat.lat];
					const lon = coordinates[0];
					const lat = coordinates[1];
					const name = String(poi.properties?.name || poi.properties?.name_en || '');
					const address = String(poi.properties?.address || '');
					const stack = new OsmSearchResultStack(
						id.osmId, id.osmClass, id.osmType, name, address, lat, lon
					);
					recordOsmItemVisit(stack);
					data_stack_store.update((items) => [...items, new StackInterface(stack, true)].slice(-25));
					on_sidebar_trigger_store.update((x) => x + 1);
					setSidebarOpen();
					return;
				}
			}

			if (MapSelectionOptions.length > 0) {
				const data_stack = get(data_stack_store);

				if (MapSelectionOptions.length === 1) {
					const option = MapSelectionOptions[0];
					if (option.data instanceof VehicleMapSelector) {
						if (option.data.trip_id) {
							data_stack.push(
								new StackInterface(
									new SingleTrip(
										option.data.chateau_id,
										option.data.trip_id,
										option.data.route_id,
										option.data.start_time,
										option.data.start_date,
										option.data.vehicle_id,
										option.data.route_type
									)
								)
							);
						} else {
							data_stack.push(
								new StackInterface(
									new VehicleSelectedStack(
										option.data.chateau_id,
										option.data.vehicle_id,
										option.data.gtfs_id
									)
								)
							);
						}
					} else if (option.data instanceof OsmStationMapSelector) {
						data_stack.push(
							new StackInterface(
								new OsmStationStack(
									option.data.osm_id,
									option.data.name,
									option.data.mode_type,
									option.data.lat,
									option.data.lon
								),
								true
							)
						);
					} else if (option.data instanceof StopMapSelector) {
						data_stack.push(
							new StackInterface(
								new StopStack(option.data.chateau_id, option.data.stop_id),
								true
							)
						);
					} else if (option.data instanceof RouteMapSelector) {
						data_stack.push(
							new StackInterface(
								new RouteStack(option.data.chateau_id, option.data.route_id)
							)
						);
					} else {
						data_stack.push(new StackInterface(new MapSelectionScreen(MapSelectionOptions)));
					}
				} else {
					data_stack.push(new StackInterface(new MapSelectionScreen(MapSelectionOptions)));
				}

				data_stack_store.update((data_stack_pointer) => data_stack);

				if (data_stack.length > 25) {
					//only use latest 25 entries
					data_stack_store.update((data_stack_pointer) =>
						data_stack_pointer.slice(data_stack.length - 25)
					);
				}

				// console.log('data stack now', get(data_stack_store));
				on_sidebar_trigger_store.update((x) => x + 1);

				setSidebarOpen();
			}
		} catch (e) {
			console.error(e);
		}
	});
}
