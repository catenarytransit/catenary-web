<script lang="ts">
	import { resolveJourneySegment } from '$lib/features/directions/journeyTripInfo';
	import { json, text } from '@sveltejs/kit';
	import { BlockStack, SingleTrip, StackInterface, StopStack } from './stackenum';
	import { onDestroy, onMount, tick } from 'svelte';
	import { fade, fly } from 'svelte/transition';
	import { locale, locales } from 'svelte-i18n';
	import { isLoading } from 'svelte-i18n';
	import { _ } from 'svelte-i18n';
	import RouteIcon from './RouteIcon.svelte';
	import { lightenColour } from './lightenDarkColour';
	import DelayDiff from './DelayDiff.svelte';
	import TimeDiff from './TimeDiff.svelte';
	import polyline from '@mapbox/polyline';
	import AlertBox from './serviceAlerts.svelte';
	import { writable, get } from 'svelte/store';
	//import stringifyObject from 'stringify-object';
	import BullseyeArrow from './svg_icons/bullseye_arrow.svelte';
	import ProgressStrip from './ProgessStrip.svelte';
	import { refilter_stops } from './makeFiltersForStop';
	import CoachSequence from './CoachSequencePage.svelte';
	import TimelineClockOutline from './icons/TimelineClockOutline.svelte';
	import { getContrastColours, getTripInfo, makeDelayLabel } from './processVehicleFeature';
	import {
		resetAdditionalVehicleFilter,
		additional_filter_for_vehicles_store
	} from './filterState';
	import {
		connectRamondaWebSocket,
		disconnectRamondaWebSocket,
		ramonda_trip_data,
		ramonda_update_data,
		ramonda_error
	} from '../ramonda_websocket';

	import {
		fixHeadsignIcon,
		fixHeadsignText,
		fixRouteIcon,
		fixRouteName,
		fixRouteNameLong,
		fixRunNumber,
		fixStationName
	} from './agencyspecific';
	import { cleanStationName, cleanPlatformName } from '../utils/national_rail_utils';
	import { displayTrainStationStopName, shouldShortenTrainStationStops } from '$lib/features/directions/trainStationStopNames';
	let is_loading_trip_data: boolean = true;
	let trip_data: Record<string, any> | null = null;
	let init_loaded = 0;
	let timezones: string[] = [];
	let error: string | null = '';
	let stoptimes_cleaned_dataset: Array<Record<string, any>> = [];
	$: cancellationTimeline = getTripCancellationTimeline(
		stoptimes_cleaned_dataset,
		trip_data?.is_cancelled === true
	);
	let current_time: number = Date.now();
	let fetchtimeout: NodeJS.Timeout | null = null;
	let bigfetchtimeout: NodeJS.Timeout | null = null;
	let updatetimecounter: NodeJS.Timeout | null = null;
	let bind_scrolling_div: null | HTMLElement = null;
	let show_scroll_button = false;
	let has_scrolled_to_current = false;
	let stop_connections: Record<string, any[]> = {};

	let coach_sequence_screen_shown: boolean = false;

	export let window_height_known: number = 500;
	onMount(() => {
		window_height_known = window.innerHeight;

		window.addEventListener('resize', () => {
			window_height_known = window.innerHeight;
		});
	});

	export let usunits: boolean;

	import {
		data_stack_store,
		on_sidebar_trigger_store,
		realtime_vehicle_locations_last_updated_store,
		realtime_vehicle_locations_store,
		realtime_vehicle_route_cache_hash_store,
		realtime_vehicle_route_cache_store,
		lock_on_gps_store,
		show_seconds_store,
		usunits_store,
		show_zombie_buses_store,
		show_my_location_store,
		custom_icons_category_to_layer_id,
		map_pointer_store,
		show_gtfs_ids_store,
		ui_theme_store,
		stops_to_hide_store,
		show_stop_codes_store,
		show_countdown_to_stop_store
	} from '../globalstores';
	//import RouteHeading from './RouteHeading.svelte';
	import { hexToRgb } from '../utils/colour';
	import { determineDarkModeToBool } from './determineDarkModeToBool';
	import NativeLands from './NativeLands.svelte';
	import { occupancy_to_symbol } from './occupancy_to_symbol';
	import StopTimeNumber from './StopTimeNumber.svelte';
	import Clock from './Clock.svelte';
	import { getTripCancellationTimeline } from './tripCancellationTimeline';
	import VehicleInfo from './vehicle_info.svelte';
	import { VehicleHistoryStack } from './stackenum';
	import ConsolidatedRouteList from './ConsolidatedRouteList.svelte';
	import CoachSequencePage from './CoachSequencePage.svelte';

	function fix_vehicle_number(chateau_id: string, vehicle_id: string) {
		if (chateau_id == 'translink-queensland-au') {
			return vehicle_id.split('_')[1];
		} else {
			return vehicle_id;
		}
	}

	function open_vehicle_history() {
		const vehicle_label =
			trip_selected.vehicle_id || trip_data?.vehicle?.label || trip_data?.vehicle?.id || null;

		if (!vehicle_label) return;

		data_stack_store.update((stack) => {
			stack.push(
				new StackInterface(
					new VehicleHistoryStack(
						trip_selected.chateau_id,
						vehicle_label,
						trip_data?.route_id || trip_selected.route_id
					)
				)
			);

			return stack;
		});
	}

	let show_seconds = get(show_seconds_store);

	show_seconds_store.subscribe((value) => {
		show_seconds = value;
	});

	let stop_id_to_alert_ids: Record<string, string[]> = {};

	let alerts: Record<string, any> = {};

	let show_gtfs_ids = get(show_gtfs_ids_store);

	show_gtfs_ids_store.subscribe((value) => {
		show_gtfs_ids = value;
	});

	let show_stop_codes = get(show_stop_codes_store);
	show_stop_codes_store.subscribe((value) => {
		show_stop_codes = value;
	});

	let show_countdown_to_stop = get(show_countdown_to_stop_store);
	show_countdown_to_stop_store.subscribe((value) => {
		show_countdown_to_stop = value;
	});

	let current_at_stop_idx_store = -1;

	let vehicle_data: any | null = null;

	let db_vehicle_label: string | null = null;

	let all_exact_stoptimes: boolean = true;

	let last_inactive_stop_idx = -1;

	let show_floating_controls = false;
	let show_original_timetable = false;
	let show_connections = false;
	let initial_load_done = false;

	onMount(() => {
		if (window.localStorage.getItem('show_original_timetable') !== null) {
			show_original_timetable = window.localStorage.getItem('show_original_timetable') === 'true';
		}
		if (window.localStorage.getItem('show_connections') !== null) {
			show_connections = window.localStorage.getItem('show_connections') === 'true';
		}
		initial_load_done = true;
	});

	$: if (initial_load_done && typeof window !== 'undefined') {
		window.localStorage.setItem('show_original_timetable', show_original_timetable.toString());
		window.localStorage.setItem('show_connections', show_connections.toString());
	}

	let moving_dot_segment_idx = -1;
	let moving_dot_progress = 0;
	let is_at_station = false;

	async function update_vehicle_rt() {
		// /get_vehicle_information_from_label/{chateau}/{vehicle_label}
		if (trip_data) {
			let unified_label = null;

			if (trip_selected.vehicle_id) {
				unified_label = trip_selected.vehicle_id;
			}

			if (trip_data.vehicle) {
				if (trip_data.vehicle?.label) {
					unified_label = trip_data.vehicle.label;
				}

				if (trip_data.vehicle?.id) {
					unified_label = trip_data.vehicle.id;
				}
			}

			if (unified_label) {
				let url = new URL(
					`https://birch.catenarymaps.org/get_vehicle_information_from_label/${trip_selected.chateau_id}/${unified_label}`
				);

				await fetch(url.toString()).then(async (response) => {
					let text = await response.text();
					try {
						const data = JSON.parse(text);

						//console.log('vehicle data', data);

						if (Array.isArray(data.data)) {
							vehicle_data = data.data[0];
						} else {
							vehicle_data = data.data;
						}

						if (vehicle_data) {
							if ([0, 1, 2, 3, 200].includes(trip_data.route_type)) {
								additional_filter_for_vehicles_store.set([
									'all',
									[
										'!',
										[
											'all',
											['==', ['get', 'chateau'], trip_selected.chateau_id],
											['==', ['get', 'trip_id'], trip_selected.trip_id]
										]
									]
								]);
							}

							let map = get(map_pointer_store);

							let contrasedcolors = getContrastColours(trip_data.color, darkMode);

							console.log(trip_data.color, 'contrasedcolors', contrasedcolors);

							let feature_id =
								'livedots_context' + '-' + trip_selected.chateau_id + '-' + trip_selected.trip_id;

							let vehicle_number = '';

							if (vehicle_data.vehicle.label) {
								vehicle_number = vehicle_data.vehicle.label;
							} else {
								vehicle_number = vehicle_data.vehicle.id;
							}

							if (map != null) {
								let livedots_context = map.getSource('livedots_context');
								if (livedots_context) {
									let new_feature = {
										type: 'Feature',
										id: feature_id,
										properties: {
											chateau: trip_selected.chateau_id,
											trip_id: trip_selected.trip_id,
											color: trip_data.color,
											text_color: trip_data.text_color,
											tripIdLabel: trip_data.trip_short_name,
											maptag: trip_data.route_short_name || trip_data.route_long_name || '',
											trip_short_name: trip_data.trip_short_name,
											route_short_name: trip_data.route_short_name,
											route_long_name: trip_data.route_long_name,
											contrastlightmode: contrasedcolors.contrastlightmode,
											contrastdarkmode: contrasedcolors.contrastdarkmode,
											contrastdarkmodebearing: contrasedcolors.contrastdarkmodebearing,
											routeId: trip_data.route_id,
											start_date: trip_selected.start_date,
											start_time: trip_selected.start_time,
											crowd_symbol: occupancy_to_symbol(vehicle_data.occupancy_status),
											delay_label: makeDelayLabel(vehicle_data.trip?.delay),
											delay: vehicle_data.trip?.delay,
											route_type: trip_data.route_type,
											headsign: trip_data.trip_headsign,
											vehicleIdLabel: fix_vehicle_number(trip_selected.chateau_id, vehicle_number)
										},
										geometry: {
											type: 'Point',
											coordinates: [vehicle_data.position.longitude, vehicle_data.position.latitude]
										}
									};

									if (map.getSource('livedots_context')) {
										map.getSource('livedots_context').setData({
											type: 'FeatureCollection',
											features: [new_feature]
										});
									}
								}
							}
						}
					} catch (e: any) {
						console.error(e);
					}
				});
			} else {
				//console.log('no vehicle label found')
			}
		}
	}

	function handle_trip_update(data: any) {
		try {
			if (data) {
				let next_stoptimes_cleaned: any[] = stoptimes_cleaned_dataset;

				let new_stop_times_queue = data.stoptimes;

				next_stoptimes_cleaned.forEach((existing_stop_time: any) => {
					let new_stop_time_to_use_idx = new_stop_times_queue.findIndex((new_stop_time: any) => {
						if (
							new_stop_time.gtfs_stop_sequence != null &&
							existing_stop_time.gtfs_stop_sequence != null
						) {
							let answer =
								new_stop_time.gtfs_stop_sequence == existing_stop_time.gtfs_stop_sequence;

							if (answer == true) {
								return answer;
							}
						}
						if (new_stop_time.gtfs_stop_id != null && existing_stop_time.gtfs_stop_id != null) {
							return new_stop_time.gtfs_stop_id == existing_stop_time.gtfs_stop_id;
						}

						return false;
					});

					if (new_stop_time_to_use_idx != -1) {
						let new_stop_time_to_use_arr = new_stop_times_queue.splice(new_stop_time_to_use_idx, 1);
						let new_stop_time_data_to_use = new_stop_time_to_use_arr[0];

						existing_stop_time.rt_platform_string = new_stop_time_data_to_use.rt_platform_string;
						// Cancellation statuses can change while the trip is open.
						if ('schedule_relationship' in new_stop_time_data_to_use) {
							existing_stop_time.schedule_relationship = new_stop_time_data_to_use.schedule_relationship;
						}

						if (typeof new_stop_time_data_to_use.rt_arrival?.time == 'number') {
							existing_stop_time.rt_arrival_time = new_stop_time_data_to_use.rt_arrival?.time;
							existing_stop_time.strike_arrival = true;
						} else {
							existing_stop_time.rt_arrival_time = null;
							existing_stop_time.strike_arrival = false;
							existing_stop_time.rt_departure_diff = null;
						}

						if (typeof new_stop_time_data_to_use.rt_departure?.time == 'number') {
							existing_stop_time.rt_departure_time = new_stop_time_data_to_use.rt_departure?.time;
							existing_stop_time.strike_departure = true;
						} else {
							existing_stop_time.rt_departure_time = null;
							existing_stop_time.strike_departure = false;
							existing_stop_time.rt_arrival_diff = null;
						}

						if (typeof existing_stop_time.rt_departure_time == 'number') {
							if (existing_stop_time.scheduled_departure_time_unix_seconds) {
								existing_stop_time.rt_departure_diff =
									existing_stop_time.rt_departure_time -
									existing_stop_time.scheduled_departure_time_unix_seconds;
							}
						}

						if (typeof existing_stop_time.rt_arrival_time == 'number') {
							if (existing_stop_time.scheduled_arrival_time_unix_seconds) {
								existing_stop_time.rt_arrival_diff =
									existing_stop_time.rt_arrival_time -
									existing_stop_time.scheduled_arrival_time_unix_seconds;
							}

							if (typeof existing_stop_time.rt_departure_time == 'number') {
								if (existing_stop_time.rt_departure_time < existing_stop_time.rt_arrival_time) {
									existing_stop_time.rt_departure_time = existing_stop_time.rt_arrival_time;
									existing_stop_time.strike_departure = true;
								}
							} else {
								if (
									existing_stop_time.scheduled_departure_time_unix_seconds <
									existing_stop_time.rt_arrival_time
								) {
									existing_stop_time.rt_departure_time = existing_stop_time.rt_arrival_time;
									existing_stop_time.strike_departure = true;
								}
							}
						}
					}
				});

				// Preserve same-stop chronology without inventing realtime data for later stops.
				next_stoptimes_cleaned.forEach((stoptime: any) => {
					if (
						typeof stoptime.rt_departure_time === 'number' &&
						typeof stoptime.rt_arrival_time === 'number' &&
						stoptime.rt_departure_time < stoptime.rt_arrival_time
					) {
						stoptime.rt_departure_time = stoptime.rt_arrival_time;
					}
				});

				stoptimes_cleaned_dataset = next_stoptimes_cleaned;
				init_loaded = Date.now();
				label_stops_on_map();
				//console.log('single trip rt update', stoptimes_cleaned_dataset);
			}
		} catch (e: any) {
			console.error(e);
		}
	}

	function getCurrentStopIndex(): number {
		if (current_at_stop_idx_store !== -1) {
			return current_at_stop_idx_store;
		}
		let next_idx = last_inactive_stop_idx + 1;
		if (next_idx < stoptimes_cleaned_dataset.length) {
			return next_idx;
		}
		return Math.max(0, stoptimes_cleaned_dataset.length - 1);
	}

	function scrollToCurrentStop(behavior: ScrollBehavior = 'smooth') {
		if (!bind_scrolling_div) return;
		const currentIdx = journeyRange?.from ?? getCurrentStopIndex();
		const stopRow = bind_scrolling_div.querySelector(`[data-stop-index="${currentIdx}"]`);
		if (stopRow) {
			stopRow.scrollIntoView({ behavior, block: 'center' });
		}
	}

	async function autoScrollToCurrentStop() {
		if (has_scrolled_to_current) return;
		if (!bind_scrolling_div || stoptimes_cleaned_dataset.length === 0) return;
		if (!journeyRange && last_inactive_stop_idx === -1 && current_at_stop_idx_store === -1) {
			return;
		}

		await tick();
		setTimeout(() => {
			if (bind_scrolling_div && !has_scrolled_to_current) {
				scrollToCurrentStop('auto');
				has_scrolled_to_current = true;
				setTimeout(checkScrollPosition, 50);
			}
		}, 100);
	}

	function checkScrollPosition() {
		if (!bind_scrolling_div) return;
		const currentIdx = journeyRange?.from ?? getCurrentStopIndex();
		const stopRow = bind_scrolling_div.querySelector(
			`[data-stop-index="${currentIdx}"]`
		) as HTMLElement | null;
		if (!stopRow) {
			show_scroll_button = false;
			return;
		}

		const containerRect = bind_scrolling_div.getBoundingClientRect();
		const rowRect = stopRow.getBoundingClientRect();

		// Current stop is below the current scroll window
		show_scroll_button = rowRect.top >= containerRect.bottom;
	}

	onDestroy(() => {
		if (fetchtimeout != null) {
			clearInterval(fetchtimeout);
		}

		if (updatetimecounter != null) {
			clearInterval(updatetimecounter);
		}
		disconnectRamondaWebSocket();
	});

	export let trip_selected: SingleTrip;
    $: journeyRange = resolveJourneySegment(stoptimes_cleaned_dataset, trip_selected.journeySegment);
	// Prefer realtime stop times when the selected segment has them.
	$: alertJourneyStart = (() => {
		const stop = stoptimes_cleaned_dataset[journeyRange?.from ?? 0];
		return stop?.rt_departure_time ?? stop?.scheduled_departure_time_unix_seconds ?? stop?.rt_arrival_time ?? stop?.scheduled_arrival_time_unix_seconds ?? null;
	})();
	$: alertJourneyEnd = (() => {
		const stop = stoptimes_cleaned_dataset[journeyRange?.to ?? stoptimes_cleaned_dataset.length - 1];
		return stop?.rt_arrival_time ?? stop?.scheduled_arrival_time_unix_seconds ?? stop?.rt_departure_time ?? stop?.scheduled_departure_time_unix_seconds ?? null;
	})();
    function journeyRail(active: boolean, dark: boolean, selected: boolean): string {
        return selected ? `background-color: ${active ? (dark ? '#fff' : '#000') : (dark ? '#6b7280' : '#9ca3af')}; border-color: ${active ? (dark ? '#fff' : '#000') : (dark ? '#6b7280' : '#9ca3af')}; opacity: 1;` : '';
    }

	export let darkMode: boolean = determineDarkModeToBool();

	function tripStopDisplayName(name: string): string {
		// Only rail trips with uniformly suffixed names abbreviate "Station".
		// Never mutate the underlying GTFS stop names used for navigation.
		const routeType = trip_data?.route_type;
		if ([0, 1, 2].includes(routeType)) {
			const shorten = shouldShortenTrainStationStops(
				routeType, stoptimes_cleaned_dataset.map(stop => stop.name)
			);
			return displayTrainStationStopName(fixStationName(name), shorten);
		}
		return cleanStationName(fixStationName(name));
	}

	function label_stops_on_map() {
		let map = get(map_pointer_store);

		let already_seen_stop_ids: string[] = [];

		let stops_features = stoptimes_cleaned_dataset
			.filter((eachstoptime: any) => {
				if (already_seen_stop_ids.indexOf(eachstoptime.stop_id) === -1) {
					already_seen_stop_ids.push(eachstoptime.stop_id);
					return true;
				}

				// for now, show duplicate stops
				return true;
				//return false;
			})
			.map((eachstoptime: any) => {
				let time_temp =
					eachstoptime.rt_departure?.time ||
					eachstoptime.rt_arrival?.time ||
					eachstoptime.scheduled_departure_time_unix_seconds ||
					eachstoptime.scheduled_arrival_time_unix_seconds;

				let time_text = '';

				if (time_temp != null) {
					time_text = new Date(time_temp * 1000).toLocaleTimeString('en-UK', {
						timeZone: eachstoptime.timezone,
						hour: '2-digit',
						minute: '2-digit'
					});
				}

				let label = `${eachstoptime.schedule_relationship == 1 ? '(X)' : ''}${time_text} ${tripStopDisplayName(eachstoptime.name)}`;

				return {
					type: 'Feature',
					properties: {
						label: label,
						stop_id: eachstoptime.stop_id,
						chateau: trip_selected.chateau_id,
						stop_route_type: trip_data.route_type,
						cancelled: eachstoptime.schedule_relationship == 1
					},
					geometry: {
						coordinates: [eachstoptime.longitude, eachstoptime.latitude],
						type: 'Point'
					}
				};
			});

		let stop_source_new = { type: 'FeatureCollection', features: stops_features };

		let stops_context = map.getSource('stops_context');
		if (stops_context) {
			stops_context.setData(stop_source_new);
		} else {
			console.error('stops_context source missing');
		}

		try {
			stops_to_hide_store.set({
				[trip_selected.chateau_id]: stoptimes_cleaned_dataset.map(
					(eachstop: any) => eachstop.stop_id
				)
			});

			refilter_stops();
		} catch (e) {
			console.error(e);
		}
	}

	let stops_to_hide = get(stops_to_hide_store);
	stops_to_hide_store.subscribe((value) => {
		stops_to_hide = value;
	});

	function shouldShowDoubleTime(stoptime: any): boolean {
		if (
			stoptime.scheduled_departure_time_unix_seconds &&
			stoptime.scheduled_arrival_time_unix_seconds
		) {
			if (
				stoptime.scheduled_departure_time_unix_seconds !=
				stoptime.scheduled_arrival_time_unix_seconds
			) {
				return true;
			}
		}

		if (stoptime.rt_departure_time && stoptime.rt_arrival_time) {
			if (stoptime.rt_departure_time != stoptime.rt_arrival_time) {
				return true;
			}
		}

		return false;
	}

	function handle_trip_initial(data: any) {
		let map = get(map_pointer_store);
		let success = true;

		if (success == true) {
			try {
				//	console.log('trip data', data);
				is_loading_trip_data = false;
				trip_data = data;

				// Build a per-stop connection map from connections_per_stop + connecting_routes
				let tmp_stop_connections: Record<string, any[]> = {};

				if (trip_data.connections_per_stop && trip_data.connecting_routes) {
					for (const [base_stop_id, per_chateau] of Object.entries(
						trip_data.connections_per_stop as Record<string, Record<string, string[]>>
					)) {
						for (const [chateau_id, route_ids] of Object.entries(
							per_chateau as Record<string, string[]>
						)) {
							const routesForChateau =
								(trip_data.connecting_routes as Record<string, Record<string, any>>)[chateau_id] ||
								{};

							for (const route_id of route_ids as string[]) {
								const routeInfo = routesForChateau[route_id];
								if (!routeInfo) continue; // backend might not have details for all

								if (!tmp_stop_connections[base_stop_id]) {
									tmp_stop_connections[base_stop_id] = [];
								}

								tmp_stop_connections[base_stop_id].push({
									chateau_id,
									route_id,
									route: routeInfo
								});
							}
						}
					}

					// Sort connections
					for (const base_stop_id in tmp_stop_connections) {
						tmp_stop_connections[base_stop_id].sort((a, b) => {
							const typeOrder: Record<number, number> = {
								2: 1, // Rail
								1: 2, // Subway, Metro
								0: 3, // Tram, Streetcar, Light rail
								4: 4 // Ferry
							};

							const a_type = a.route.route_type;
							const b_type = b.route.route_type;

							const a_order = typeOrder[a_type] ?? 5;
							const b_order = typeOrder[b_type] ?? 5;

							if (a_order !== b_order) {
								return a_order - b_order;
							}

							// Secondary sort by name
							const a_name = a.route.short_name || a.route.long_name || '';
							const b_name = b.route.short_name || b.route.long_name || '';
							return a_name.localeCompare(b_name);
						});
					}
				}

				stop_connections = tmp_stop_connections;

				map?.getSource('transit_shape_context_for_stop')?.setData({
					type: 'FeatureCollection',
					features: []
				});

				if (data.shape_polyline) {
					let geojson_polyline_geo = polyline.toGeoJSON(data.shape_polyline);

					let geojson_polyline = {
						geometry: geojson_polyline_geo,
						type: 'Feature',
						properties: {
							text_color: data.text_color,
							color: data.color,
							route_label: data.route_short_name || data.route_long_name
						}
					};

					//		console.log(' geojson_polyline ', geojson_polyline);

					let geojson_source_new = { type: 'FeatureCollection', features: [geojson_polyline] };

					//	console.log(' geojson_source_new ', geojson_source_new);

					if (map != null) {
						//console.log('map is not null');
						let transit_shape_context = map.getSource('transit_shape_context');
						if (transit_shape_context) {
							transit_shape_context.setData(geojson_source_new);
						}

						let transit_shape_detour = map.getSource('transit_shape_context_detour');

						if (transit_shape_detour) {
							if (data.old_shape_polyline) {
								transit_shape_detour.setData({
									type: 'FeatureCollection',
									features: [
										{
											geometry: polyline.toGeoJSON(data.old_shape_polyline),
											type: 'Feature',
											properties: {
												text_color: data.text_color,
												color: data.color,
												route_label: data.route_short_name || data.route_long_name
											}
										}
									]
								});
							} else {
								transit_shape_detour.setData({ type: 'FeatureCollection', features: [] });
							}
						}
					}
				} else {
					map?.getSource('transit_shape_context')?.setData({
						type: 'FeatureCollection',
						features: []
					});
					map?.getSource('transit_shape_context_detour')?.setData({
						type: 'FeatureCollection',
						features: []
					});
					map?.getSource('transit_shape_context_for_stop')?.setData({
						type: 'FeatureCollection',
						features: []
					});
				}

				if (map != null) {
					update_vehicle_rt();
				}

				//load alerts in
				alerts = trip_data.alert_id_to_alert;

				Object.keys(alerts).forEach((alert_id) => {
					let alert = alerts[alert_id];
					alert.informed_entity.forEach((each_entity: any) => {
						if (each_entity.stop_id) {
							if (stop_id_to_alert_ids[each_entity.stop_id] == undefined) {
								stop_id_to_alert_ids[each_entity.stop_id] = [alert_id];
							} else {
								stop_id_to_alert_ids[each_entity.stop_id].push(alert_id);
							}
						}
					});
				});

				console.log('alerts', alerts);

				let stoptimes_cleaned: any[] = [];

				if (trip_data.tz != null) {
					if (timezones.indexOf(trip_data.tz) === -1) {
						timezones.push(trip_data.tz);
					}
				}

				const getServiceDateTimestamp = (date_str: string, tz: string) => {
					try {
						const [y, m, d] = date_str.split('-').map(Number);
						let time = Date.UTC(y, m - 1, d, 0, 0, 0);
						for (let i = 0; i < 3; i++) {
							const date = new Date(time);
							const parts = new Intl.DateTimeFormat('en-US', {
								timeZone: tz,
								hour: 'numeric',
								minute: 'numeric',
								second: 'numeric',
								hour12: false
							}).formatToParts(date);
							let hour = 0,
								minute = 0,
								second = 0;
							parts.forEach((p) => {
								if (p.type === 'hour') hour = parseInt(p.value);
								if (p.type === 'minute') minute = parseInt(p.value);
								if (p.type === 'second') second = parseInt(p.value);
							});
							if (hour === 0 && minute === 0 && second === 0) break;
							let currentSeconds = hour * 3600 + minute * 60 + second;
							if (hour > 12) {
								time += (24 - hour) * 3600 * 1000 - minute * 60 * 1000 - second * 1000;
							} else {
								time -= hour * 3600 * 1000 + minute * 60 * 1000 + second * 1000;
							}
						}
						return time / 1000;
					} catch (e) {
						console.error('Error calculating service date timestamp', e);
						return 0;
					}
				};

				let midnight_unix = 0;
				if (data.service_date && data.tz) {
					midnight_unix = getServiceDateTimestamp(data.service_date, data.tz);
				}

				let index = 0;
				data.stoptimes.forEach((stoptime: any) => {
					if (!stoptime.name && stoptime.stop_name) {
						stoptime.name = stoptime.stop_name;
					}

					if (midnight_unix !== 0) {
						if (stoptime.arrival != null && !stoptime.scheduled_arrival_time_unix_seconds) {
							stoptime.scheduled_arrival_time_unix_seconds = midnight_unix + stoptime.arrival;
						}
						if (stoptime.departure != null && !stoptime.scheduled_departure_time_unix_seconds) {
							stoptime.scheduled_departure_time_unix_seconds = midnight_unix + stoptime.departure;
						}
					}

					if (timezones.indexOf(stoptime.timezone) === -1) {
						timezones.push(stoptime.timezone);
					}

					let stoptime_to_use = {
						...stoptime,
						strike_departure: false,
						strike_arrival: false,
						rt_arrival_diff: null,
						rt_departure_diff: null
					};

					if (stoptime_to_use.rt_arrival?.time) {
						stoptime_to_use.rt_arrival_time = stoptime_to_use.rt_arrival?.time;
						stoptime_to_use.strike_arrival = true;

						if (stoptime_to_use.scheduled_arrival_time_unix_seconds) {
							if (
								stoptime_to_use.scheduled_arrival_time_unix_seconds >
								stoptime_to_use.rt_departure?.time
							) {
								stoptime_to_use.rt_arrival_time = stoptime_to_use.rt_departure?.time;

								stoptime_to_use.strike_arrival = true;
							}
						}
					}

					if (stoptime_to_use.rt_departure?.time) {
						stoptime_to_use.rt_departure_time = stoptime_to_use.rt_departure?.time;
						stoptime_to_use.strike_departure = true;
					}

					//prevents departure prior to arrival
					if (stoptime_to_use.scheduled_departure_time_unix_seconds) {
						if (stoptime_to_use.rt_arrival?.time) {
							if (
								stoptime_to_use.scheduled_departure_time_unix_seconds <
								stoptime_to_use.rt_arrival?.time
							) {
								stoptime_to_use.rt_departure_time = stoptime_to_use.rt_arrival?.time;

								stoptime_to_use.strike_departure = true;
							}
						}
					}

					if (typeof stoptime_to_use.rt_departure_time == 'number') {
						if (stoptime_to_use.scheduled_departure_time_unix_seconds) {
							stoptime_to_use.rt_departure_diff =
								stoptime_to_use.rt_departure_time -
								stoptime_to_use.scheduled_departure_time_unix_seconds;
						}
					}

					if (typeof stoptime_to_use.rt_arrival_time == 'number') {
						if (stoptime_to_use.scheduled_arrival_time_unix_seconds) {
							stoptime_to_use.rt_arrival_diff =
								stoptime_to_use.rt_arrival_time -
								stoptime_to_use.scheduled_arrival_time_unix_seconds;
						}
					}

					stoptime.show_both_departure_and_arrival = false;

					if (
						stoptime_to_use.scheduled_arrival_time_unix_seconds &&
						stoptime_to_use.scheduled_departure_time_unix_seconds
					) {
						// if both are different by more than 1 minute, show both

						if (
							Math.abs(
								stoptime_to_use.scheduled_arrival_time_unix_seconds -
									stoptime_to_use.scheduled_departure_time_unix_seconds
							) > 60
						) {
							stoptime.show_both_departure_and_arrival = true;
						}

						if (
							stoptime_to_use.scheduled_arrival_time_unix_seconds ==
								stoptime_to_use.scheduled_departure_time_unix_seconds &&
							stoptime_to_use.rt_arrival_time == stoptime_to_use.rt_departure_time
						) {
							stoptime.show_both_departure_and_arrival = false;
						}
					}

					stoptimes_cleaned.push(stoptime_to_use);
					index = index + 1;
				});

				// Preserve same-stop chronology without inventing realtime data for later stops.
				stoptimes_cleaned.forEach((stoptime: any) => {
					if (
						typeof stoptime.rt_departure_time === 'number' &&
						typeof stoptime.rt_arrival_time === 'number' &&
						stoptime.rt_departure_time < stoptime.rt_arrival_time
					) {
						stoptime.rt_departure_time = stoptime.rt_arrival_time;
					}
				});

				let all_timepoints_empty = data.stoptimes.every(
					(stoptime: any) => stoptime.timepoint == null
				);

				if (all_timepoints_empty) {
					all_exact_stoptimes = true;
				} else {
					let all_timepoints_true = data.stoptimes.every(
						(stoptime: any) => stoptime.timepoint == true
					);
					all_exact_stoptimes = all_timepoints_true;
				}

				stoptimes_cleaned_dataset = stoptimes_cleaned;

				console.log('stoptimes_cleaned_dataset', stoptimes_cleaned_dataset);
				init_loaded = Date.now();
				console.log('refresh component');
				error = null;
				label_stops_on_map();
			} catch (e: any) {
				console.error(e);
				error = e;
				//console.log(stringifyObject(trip_selected, { indent: '  ', singleQuotes: false }));

				// retry removed here
			}
		}
	}

	$: if (trip_selected) {
		is_loading_trip_data = true;
		error = null;
		has_scrolled_to_current = false;
		show_scroll_button = false;

		connectRamondaWebSocket(trip_selected.chateau_id, {
			trip_id: trip_selected.trip_id,
			start_date: trip_selected.start_date,
			start_time: trip_selected.start_time
		});
	}

	$: if (
		bind_scrolling_div &&
		stoptimes_cleaned_dataset.length > 0 &&
		(journeyRange || last_inactive_stop_idx !== -1 || current_at_stop_idx_store !== -1)
	) {
		autoScrollToCurrentStop();
	}

	$: if ($ramonda_trip_data) {
		handle_trip_initial($ramonda_trip_data);
	}

	$: if ($ramonda_update_data) {
		handle_trip_update($ramonda_update_data);
	}

	$: if ($ramonda_error) {
		error = $ramonda_error;
		is_loading_trip_data = false;
	}

	onMount(() => {
		if (fetchtimeout != null) {
			clearInterval(fetchtimeout);
		}

		if (updatetimecounter != null) {
			clearInterval(updatetimecounter);
		}

		update_vehicle_rt();

		fetchtimeout = setInterval(() => {
			update_vehicle_rt();
		}, 1_000);

		updatetimecounter = setInterval(() => {
			current_time = Date.now();

			let last_departed_idx = -1;
			let current_at_stop_idx = -1;
			const nowSec = current_time / 1000;

			stoptimes_cleaned_dataset.forEach((stoptime: any, i: number) => {
				// Prefer RT; fall back to scheduled/interpolated
				const dep =
					typeof stoptime.rt_departure_time === 'number'
						? stoptime.rt_departure_time
						: (stoptime.scheduled_departure_time_unix_seconds ??
							stoptime.interpolated_stoptime_unix_seconds ??
							null);

				// If there’s a real-time arrival we’ll also clamp dep >= arr
				if (dep != null && dep <= nowSec) {
					last_departed_idx = i;
				}

				const arr =
					typeof stoptime.rt_arrival_time === 'number'
						? stoptime.rt_arrival_time
						: (stoptime.scheduled_arrival_time_unix_seconds ?? null);

				const hasDeparted = dep != null && dep <= nowSec;
				const hasArrived = arr != null && arr <= nowSec;

				if (hasDeparted) {
					last_departed_idx = i;
				} else if (hasArrived && !hasDeparted && current_at_stop_idx === -1) {
					// first "arrived but not departed" is the current dwell stop
					current_at_stop_idx = i;
				}
			});

			// expose to template
			last_inactive_stop_idx = last_departed_idx;
			current_at_stop_idx_store = current_at_stop_idx;

			// Calculate moving dot state
			is_at_station = current_at_stop_idx !== -1;
			moving_dot_segment_idx = -1;
			moving_dot_progress = 0;

			if (
				!is_at_station &&
				last_departed_idx !== -1 &&
				last_departed_idx < stoptimes_cleaned_dataset.length - 1
			) {
				const prevStop = stoptimes_cleaned_dataset[last_departed_idx];
				const nextStop = stoptimes_cleaned_dataset[last_departed_idx + 1];

				const dep =
					typeof prevStop.rt_departure_time === 'number'
						? prevStop.rt_departure_time
						: (prevStop.scheduled_departure_time_unix_seconds ??
							prevStop.interpolated_stoptime_unix_seconds ??
							null);

				const arr =
					typeof nextStop.rt_arrival_time === 'number'
						? nextStop.rt_arrival_time
						: (nextStop.scheduled_arrival_time_unix_seconds ?? null);

				if (dep != null && arr != null && arr > dep) {
					moving_dot_segment_idx = last_departed_idx;
					const total = arr - dep;
					const elapsed = nowSec - dep;
					moving_dot_progress = Math.max(0, Math.min(1, elapsed / total));
				}
			}
			checkScrollPosition();
		}, 100);

		return () => {
			clearInterval(fetchtimeout);
			clearInterval(updatetimecounter);
			clearInterval(bigfetchtimeout);

			let map = get(map_pointer_store);

			map?.getSource('livedots_context')?.setData({
				type: 'FeatureCollection',
				features: []
			});

			stops_to_hide_store.set({});

			refilter_stops();

			resetAdditionalVehicleFilter();
		};
	});
</script>

{#if error != null}
	<div>
		<p>Error from server:</p>
		<p class="font-mono">{error}</p>
		<p>Request made:</p>
		<p class="text-wrap text-xs font-mono">
			{@html JSON.stringify(trip_selected, null, '\t').replace(/\n/g, '<br />')}
		</p>
		<p>
			Report this error to the Catenary Discussions page or the frontend issues page on GitHub: <a
				href="https://github.com/orgs/catenarytransit/discussions"
				target="_blank"
				class="underline text-blue-500 dark:text-blue-300"
				>https://github.com/orgs/catenarytransit/discussions</a
			>
		</p>
	</div>
{/if}
{#if is_loading_trip_data}
	{#each [0, 1, 2, 3, 4, 5, 6, 7, 8] as it}
		<div class="w-full p-3 flex flex-col gap-y-2">
			<div class="h-5 w-1/2 bg-gray-400 dark:bg-gray-800 rounded-lg animate-pulse"></div>
			<div class="h-3 w-1/4 bg-gray-400 dark:bg-gray-800 rounded-lg animate-pulse"></div>
			<div class="h-3 w-2/5 bg-gray-400 dark:bg-gray-800 rounded-lg animate-pulse"></div>
		</div>
	{/each}
{:else if trip_data != null}
	<div class="px-3">
		{#await import('./RouteHeading.svelte') then { default: RouteHeading }}
			<RouteHeading
				color={trip_data.color}
				text_color={trip_data.text_color}
				route_id={trip_data.route_id}
				chateau_id={trip_selected.chateau_id}
				agency_id={trip_data.agency_id}
				agency_name={trip_data.agency_name}
				trip_short_name={trip_data.trip_short_name}
				vehicle={fix_vehicle_number(
					trip_selected.chateau_id,
					trip_data.vehicle?.label || trip_data.vehicle?.id || trip_selected.vehicle_id
				)}
				vehicle_history_clickable={true}
				on:vehicle={open_vehicle_history}
				arrow={true}
				text={fixHeadsignText(
					trip_data.trip_headsign,
					trip_selected.chateau_id,
					trip_data.route_short_name || trip_data.route_long_name
				)}
				icon={fixHeadsignIcon(trip_data.trip_headsign)}
				run_number={fixRunNumber(
					trip_selected.chateau_id,
					trip_data.route_type,
					trip_data.route_id,
					trip_data.trip_short_name,
					trip_data.vehicle?.label || trip_data.vehicle?.id,
					trip_data.trip_id
				)}
				short_name={trip_data.route_short_name}
				long_name={trip_data.route_long_name}
				{darkMode}
				disable_pdf={true}
				route_type={trip_data.route_type}
				make_clickable_route_name={true}
			>
				<div slot="controls" class="relative">
					<button
						on:click={() => (show_floating_controls = !show_floating_controls)}
						class="p- rounded-full hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300 focus:outline-none transition-colors"
						title={$_('settings', { default: 'Settings' })}
					>
						<span class="material-symbols-outlined text-xs"> discover_tune </span>
					</button>

					{#if show_floating_controls}
						<div
							class="absolute top-full mt-2 right-0 bg-white dark:bg-gray-800 p-4 rounded-xl shadow-xl z-[100] border border-gray-200 dark:border-gray-700 w-64"
						>
							<div class="flex flex-col gap-y-3">
								<div class="flex flex-row w-full justify-between items-center mb-1">
									<span class="font-bold text-sm">{$_('settings', { default: 'Settings' })}</span>
									<button
										on:click={() => (show_floating_controls = false)}
										class="text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
									>
										<svg
											xmlns="http://www.w3.org/2000/svg"
											width="20"
											height="20"
											viewBox="0 0 24 24"
											fill="none"
											stroke="currentColor"
											stroke-width="2"
											stroke-linecap="round"
											stroke-linejoin="round"
											><line x1="18" y1="6" x2="6" y2="18"></line><line
												x1="6"
												y1="6"
												x2="18"
												y2="18"
											></line></svg
										>
									</button>
								</div>
								<div class="flex flex-row gap-x-2 items-center">
									<input
										type="checkbox"
										class="accent-seashore w-4 h-4 cursor-pointer"
										bind:checked={show_original_timetable}
									/>
									<p
										class="text-sm cursor-pointer select-none"
										on:click={() => (show_original_timetable = !show_original_timetable)}
									>
										{$_('single_trip_info_screen_original', { default: 'Show original timetable' })}
									</p>
								</div>

								<div class="flex flex-row gap-x-2 items-center">
									<input
										type="checkbox"
										class="accent-seashore w-4 h-4 cursor-pointer"
										checked={show_countdown_to_stop}
										on:click={() => {
											show_countdown_to_stop_store.update((x) => !x);
											window.localStorage.show_countdown_to_stop = get(
												show_countdown_to_stop_store
											);
										}}
									/>
									<p
										class="text-sm cursor-pointer select-none"
										on:click={() => {
											show_countdown_to_stop_store.update((x) => !x);
											window.localStorage.show_countdown_to_stop = get(
												show_countdown_to_stop_store
											);
										}}
									>
										{$_('single_trip_info_screen_countdown', { default: 'Show countdown' })}
									</p>
								</div>

								<div class="flex flex-row gap-x-2 items-center">
									<input
										type="checkbox"
										class="accent-seashore w-4 h-4 cursor-pointer"
										bind:checked={show_connections}
									/>
									<p
										class="text-sm cursor-pointer select-none"
										on:click={() => (show_connections = !show_connections)}
									>
										{$_('single_trip_info_screen_connections', { default: 'Show connections' })}
									</p>
								</div>
							</div>
						</div>
					{/if}
				</div>
			</RouteHeading>
		{:catch error}
			<p class="p-4 text-red-500">Error loading component: {error.message}</p>
		{/await}

		<span class={`block ${window_height_known < 600 ? 'leading-none text-xs' : 'mt-1 text-sm'}`} />

		<p class={`${window_height_known < 600 ? ' text-xs' : 'text-sm'} leading-none`}>
			{#if show_gtfs_ids}
				{$_('tripid')}
				{trip_selected.trip_id}
			{/if}
			{#if trip_data.block_id != null}
				<span>{' | '}</span>
				<span
					on:click={() => {
						data_stack_store.update((x) => {
							console.log(trip_selected.chateau_id, trip_data.block_id, trip_data.service_date);
							x.push(
								new StackInterface(
									new BlockStack(
										trip_selected.chateau_id,
										trip_data.block_id,
										trip_data.service_date
									)
								)
							);

							return x;
						});
					}}
					class="underline text-blue-800 dark:text-blue-300 hover:text-blue-700 dark:hover:text-blue-200 cursor-pointer"
					>{$_('block')} {trip_data.block_id}</span
				>
			{/if}
		</p>

		<p class={`${window_height_known < 600 ? ' text-xs' : 'text-sm'} leading-none`}>
			{#if timezones.filter((x) => x != null).length == 1}
				{$_('timezone')}: {timezones[0]}
			{:else}
				{$_('timezone')}: {timezones.filter((x) => x != null).join(', ')}
			{/if}
		</p>
	</div>

	{#if trip_data.is_cancelled}
		<div class="mx-3">
			<p class="text-red-600 dark:text-red-500 text-lg font-bold">{$_('cancelled')}</p>
		</div>
	{/if}

	{#if trip_data.deleted}
		<div class="mx-3">
			<p class="text-red-600 dark:text-red-500 text-lg font-bold">{$_('deleted')}</p>
		</div>
	{/if}

	<div class="relative h-full overflow-hidden flex flex-col">
		<div
			bind:this={bind_scrolling_div}
			on:scroll={checkScrollPosition}
			class="flex flex-col catenary-scroll overflow-y-scroll h-full px-3 pt-2"
			style:border-top={`3px solid ${trip_data.color}`}
		>
			{#if show_gtfs_ids}
				<div class="font-mono px-3">
					<div class="text-xs md:text-sm font-mono text-gray-500 dark:text-gray-400 leading-none">
						Château: <span class="font-bold">{trip_selected.chateau_id}</span>
						<br />
						Route: <span class="font-bold">{trip_selected.route_id}</span>

						{#if trip_selected.start_date}
							<p>Start date: {trip_selected.start_date}</p>
						{/if}

						{#if trip_selected.start_time}
							<p>Start time: {trip_selected.start_time}</p>
						{/if}
					</div>
				</div>
			{/if}

			{#if trip_data.consist || trip_data.sbb_formation}
				<div class="px-3 my-2">
					<div class="flex p-1 bg-gray-200 dark:bg-gray-800 rounded-[30px] w-full">
						<button
							class="flex-1 py-1.5 text-center text-sm font-semibold rounded-[30px] transition-colors {!coach_sequence_screen_shown
								? 'bg-white dark:bg-gray-600 text-black dark:text-white shadow-sm'
								: 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}"
							on:click={() => {
								coach_sequence_screen_shown = false;
							}}
						>
							{$_('cs_journey_info', { default: 'Journey information' })}
						</button>
						<button
							class="flex-1 py-1.5 text-center text-sm font-semibold rounded-[30px] transition-colors {coach_sequence_screen_shown
								? 'bg-white dark:bg-gray-600 text-black dark:text-white shadow-sm'
								: 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}"
							on:click={() => {
								coach_sequence_screen_shown = true;
							}}
						>
							{$_('cs_train_formation', { default: 'Train formation' })}
						</button>
					</div>
				</div>
			{/if}

			{#if coach_sequence_screen_shown && (trip_data.consist || trip_data.sbb_formation)}
				<CoachSequencePage
					coach_sequence={trip_data.consist}
					sbb_formation={trip_data.sbb_formation}
					close_coach_page={() => {
						coach_sequence_screen_shown = false;
					}}
				/>
			{/if}

			{#if !coach_sequence_screen_shown}
				{#if vehicle_data}
					<div>
						<span class="text-xs">
							{$_('lastupdated')}: <TimeDiff
								show_seconds={true}
								show_brackets={false}
								diff={vehicle_data.timestamp - current_time / 1000}
							/>
						</span>
						{#if vehicle_data.position?.speed != null}
							<span class="text-xs">
								<span class="px-2">{''}</span>
								{$_('speed')}:

								{#if usunits}
									{(vehicle_data.position?.speed * 2.23694).toFixed(2)} mph
								{:else}
									{(vehicle_data.position?.speed * 3.6).toFixed(2)} km/h
								{/if}
							</span>{/if}

						{#if vehicle_data.occupancy_status != null}
							<p
								class={`text-xs ${vehicle_data.occupancy_status == 3 ? 'text-amber-600 dark:text-amber-400' : ''} ${[4, 5, 6, 8].includes(vehicle_data.occupancy_status) ? 'text-red-600 dark:text-red-400' : ''}`}
							>
								{$_('occupancy_status')}:
								<span class="rounded-full px-0.5 py-0.5"
									>{occupancy_to_symbol(vehicle_data.occupancy_status)}</span
								>
								{#if vehicle_data.occupancy_status == 0}
									{$_('occupancy_status_empty')}
								{:else if vehicle_data.occupancy_status == 1}
									{$_('occupancy_status_many_seats_available')}
								{:else if vehicle_data.occupancy_status == 2}
									{$_('occupancy_status_few_seats_available')}
								{:else if vehicle_data.occupancy_status == 3}
									{$_('occupancy_status_standing_room_only')}
								{:else if vehicle_data.occupancy_status == 4}
									{$_('occupancy_status_crushed_standing_room_only')}
								{:else if vehicle_data.occupancy_status == 5}
									{$_('occupancy_status_full')}
								{:else if vehicle_data.occupancy_status == 6}
									{$_('occupancy_status_not_accepting_passengers')}
								{:else if vehicle_data.occupancy_status == 7}
									{$_('occupancy_status_no_data')}
								{:else if vehicle_data.occupancy_status == 8}
									{$_('occupancy_status_not_boardable')}
								{/if}
							</p>{/if}

						{#if vehicle_data.occupancy_percentage != null && vehicle_data.occupancy_percentage != 0}
							<p class="text-xs">
								{$_('occupancy_percentage')}: {vehicle_data.occupancy_percentage}%
							</p>
						{/if}
					</div>
				{/if}

				<div class="pb-1">
					<VehicleInfo
						chateau={trip_selected.chateau_id}
						label={trip_selected.vehicle_id || trip_data.vehicle?.label || trip_data.vehicle?.id}
						route_id={trip_data.route_id}
					/>
				</div>

				{#if all_exact_stoptimes == true}
					<div class="flex flex-row">
						<div class="rounded-2xl flex flex-row text-xs dark:bg-opacity-70 mr-auto">
							<svg
								xmlns="http://www.w3.org/2000/svg"
								viewBox="0 0 24 24"
								class="h-5 w-5 align-middle"
								><title>timeline-clock</title><path
									fill="currentColor"
									d="M4 2V8H2V2H4M2 22V16H4V22H2M5 12C5 13.11 4.11 14 3 14C1.9 14 1 13.11 1 12C1 10.9 1.9 10 3 10C4.11 10 5 10.9 5 12M16 4C20.42 4 24 7.58 24 12C24 16.42 20.42 20 16 20C12.4 20 9.36 17.62 8.35 14.35L6 12L8.35 9.65C9.36 6.38 12.4 4 16 4M15 13L19.53 15.79L20.33 14.5L16.5 12.2V7H15V13Z"
								/></svg
							>

							<span class="align-middle my-auto ml-1 font-semibold">
								{$_('allexact')}
							</span>
						</div>
					</div>
				{/if}

				{#if trip_data.rt_shape}
					<div class="text-orange-500 italics text-semibold text-sm">{$_('new_rt_shape')}</div>
				{/if}

				<AlertBox
					{alerts}
					chateau={trip_selected.chateau_id}
					default_tz={trip_data.tz || null}
					journeyStart={alertJourneyStart}
					journeyEnd={alertJourneyEnd}
					expanded={false}
				/>

				<table class="w-full border-collapse">
					{#each stoptimes_cleaned_dataset as stoptime, i}
						{@const inJourney = journeyRange && i >= journeyRange.from && i <= journeyRange.to}
                        {@const journeyEndpoint = journeyRange && (i === journeyRange.from || i === journeyRange.to)}
                        {@const topInJourney = journeyRange && i > journeyRange.from && i <= journeyRange.to}
                        {@const bottomInJourney = journeyRange && i >= journeyRange.from && i < journeyRange.to}
                        {@const connectionKey = stop_connections[stoptime.stop_id] ? stoptime.stop_id : null}
						{@const isDoubleTime = shouldShowDoubleTime(stoptime)}
						{@const isLastStop = i === stoptimes_cleaned_dataset.length - 1}
						{@const isCancelledStop = cancellationTimeline.cancelledStops[i] ?? false}
						{@const isDashedArrivalLine =
							i > 0 ? cancellationTimeline.dashedSegments[i - 1] : cancellationTimeline.truncatedStops[i]}
						{@const isDashedTopLine = isDashedArrivalLine}
						{@const isDashedBottomLine = cancellationTimeline.dashedSegments[i] ?? false}
						<!-- Pearl centers are 4px margin + half of their rendered 8px/12px diameter. -->
						{@const pearlCenter = !journeyRange && is_at_station && i === current_at_stop_idx_store ? '0.625rem' : '0.5rem'}
						{@const mainRealtimeTime =
							stoptime.rt_departure_time ?? (!isDoubleTime ? stoptime.rt_arrival_time : null)}
						{@const mainDisplayTime =
							mainRealtimeTime ??
							stoptime.scheduled_departure_time_unix_seconds ??
							stoptime.scheduled_arrival_time_unix_seconds ??
							stoptime.interpolated_stoptime_unix_seconds}
						{@const mainRealtimeDiff =
							typeof stoptime.rt_departure_time === 'number'
								? stoptime.rt_departure_diff
								: !isDoubleTime && typeof stoptime.rt_arrival_time === 'number'
									? stoptime.rt_arrival_diff
									: null}

						{#if isDoubleTime}
							<!-- Arrival Row -->
							<tr class:journey-active={!!inJourney} class:journey-muted={!!journeyRange && !inJourney} class={`min-h-[3rem] ${!journeyRange && i <= last_inactive_stop_idx ? 'opacity-60' : ''}`}>
								<!-- Time Column: Scheduled Arrival -->
								{#if show_original_timetable}
									<td
										class="align-top text-right whitespace-nowrap pl-2 pr-3 {!journeyRange && i <=
										last_inactive_stop_idx
											? 'opacity-70'
											: ''}"
									>
										{#if stoptime.scheduled_arrival_time_unix_seconds != null}
											<div class="journey-time leading-none text-gray-400 dark:text-gray-500 text-sm mt-0.5">
												<Clock
													timezone={stoptime.timezone || trip_data.tz}
													time_seconds={stoptime.scheduled_arrival_time_unix_seconds}
													{show_seconds}
												/>
											</div>
										{/if}
									</td>
								{/if}

								<!-- Time Column: Real-time Arrival -->
								<td
									class="align-top text-right whitespace-nowrap {!journeyRange && i <= last_inactive_stop_idx
										? 'opacity-70'
										: ''}"
								>
									<div class="flex flex-col items-end mt-0.5">
										<div class="flex flex-row gap-2 justify-end">
											<div class={`journey-time leading-none text-sm ${isLastStop ? 'font-bold' : 'font-normal'}`}>
												<Clock
													timezone={stoptime.timezone || trip_data.tz}
													time_seconds={stoptime.rt_arrival_time ||
														stoptime.scheduled_arrival_time_unix_seconds ||
														stoptime.interpolated_stoptime_unix_seconds}
													{show_seconds}
												/>
											</div>
										</div>

										<!-- Arrival Delay -->
										{#if stoptime.rt_arrival_diff}
											<div class="leading-none">
												<DelayDiff
													alltextclass="text-xs font-normal"
													use_symbol_sign={true}
													use_ticks={true}
													{show_seconds}
													diff={stoptime.rt_arrival_diff}
												/>
											</div>
										{/if}
									</div>

									<!-- Arrival Countdown -->
								{#if show_countdown_to_stop}
										<div class="leading-none text-xs opacity-75 mt-0.5">
											<TimeDiff
												diff={(stoptime.rt_arrival_time ||
													stoptime.scheduled_arrival_time_unix_seconds ||
													stoptime.interpolated_stoptime_unix_seconds) -
													current_time / 1000}
												{show_seconds}
												show_brackets={false}
												use_ticks={true}
												space_between={false}
												textclass={'text-xs slashed-zero tabular-nums'}
											/>
										</div>
								{/if}
								</td>

								

								<!-- Pearl Chain Column: Just the line -->
								<td class="w-4 relative p-0 align-top">
									<div
										class="absolute top-0 bottom-0 left-1/2 -ml-px w-full h-full flex flex-col items-center"
									>
										<!-- Do not draw a connector above the first pearl. -->
										{#if i > 0}
										<!-- Continuous Line -->
										<div
											class={isDashedArrivalLine
											? 'w-0.5 h-full border-l-2 border-dashed border-red-600 dark:border-red-500'
											: 'bg-gray-700 dark:bg-gray-300 w-0.5 h-full'}
											style={`opacity: ${!journeyRange && i <= last_inactive_stop_idx ? '0.4' : '1'}; ${journeyRail(!!topInJourney, darkMode, !!journeyRange)}`}
										></div>
										{/if}
									</div>
								</td>

								<!-- Content Column: Empty -->
								<td class="align-top pb-0 pl-4"></td>
							</tr>
						{/if}

						<!-- Main/Departure Row -->
						<tr data-stop-index={i} class:journey-active={!!inJourney} class:journey-muted={!!journeyRange && !inJourney} class:journey-endpoint={!!journeyEndpoint} class="min-h-[3rem]">
							<!-- Time Column: Scheduled Departure (or single time) -->
							{#if show_original_timetable}
								<td
									class="align-top text-right whitespace-nowrap pl-2 pr-3 {!journeyRange && i <=
									last_inactive_stop_idx
										? 'opacity-70'
										: ''}"
								>
									{#if stoptime.scheduled_departure_time_unix_seconds != null || stoptime.scheduled_arrival_time_unix_seconds != null}
										<div class="journey-time leading-none text-gray-400 dark:text-gray-500 text-sm mt-0.5">
											<Clock
												timezone={stoptime.timezone || trip_data.tz}
												time_seconds={stoptime.scheduled_departure_time_unix_seconds ||
													stoptime.scheduled_arrival_time_unix_seconds}
												{show_seconds}
											/>
										</div>
									{/if}
								</td>
							{/if}

							<!-- Time Column: Real-time Departure (or single time) -->
							<td
								class="align-top text-right whitespace-nowrap {!journeyRange && i <= last_inactive_stop_idx
									? 'opacity-70'
									: ''}"
							>
								<div class="flex flex-col items-end mt-0.5">
									<div class="flex flex-row gap-2 justify-end">
										<div class="journey-time font-bold leading-none text-sm">
											<Clock
												timezone={stoptime.timezone || trip_data.tz}
												time_seconds={mainDisplayTime}
												{show_seconds}
											/>
										</div>
									</div>

									<!-- Departure Delay -->
									{#if typeof mainRealtimeDiff === 'number'}
										<div class="leading-none">
											<DelayDiff
												alltextclass="text-xs"
												use_symbol_sign={true}
													use_ticks={true}
												{show_seconds}
												diff={mainRealtimeDiff}
											/>
										</div>
									{/if}
								</div>

								<!-- Countdown Column -->
							{#if show_countdown_to_stop}
									<div class="leading-none text-xs  opacity-75 mt-0.5">
										<TimeDiff
											diff={mainDisplayTime - current_time / 1000}
											{show_seconds}
											show_brackets={false}
											space_between={false}
											use_ticks={true}
											textclass={'text-xs slashed-zero tabular-nums'}
										/>
									</div>
							{/if}
							</td>

							

							<!-- Pearl Chain Column -->
							<td class="w-4 relative p-0 align-top">
								<div
									class="absolute top-0 bottom-0 left-1/2 -ml-px w-full h-full flex flex-col items-center"
								>
									<!-- Top Line -->
									{#if i > 0}
										<div
											class={isDashedTopLine
												? 'w-0.5 absolute top-0 border-l-2 border-dashed border-red-600 dark:border-red-500'
												: 'bg-gray-800 dark:bg-gray-300 w-0.5 absolute top-0 bg-current'}
											style={`height: ${pearlCenter}; opacity: ${!journeyRange && i <= last_inactive_stop_idx - 1 ? '0.4' : '1'}; ${journeyRail(!!topInJourney, darkMode, !!journeyRange)}`}
										></div>
									{/if}

									<!-- Bottom Line -->
									{#if !isLastStop}
										<div
											class={isDashedBottomLine
												? 'w-0.5 absolute bottom-0 border-l-2 border-dashed border-red-600 dark:border-red-500'
												: 'bg-gray-800 dark:bg-gray-300 w-0.5 absolute bottom-0 bg-current'}
											style={`top: ${pearlCenter}; opacity: ${!journeyRange && i <= last_inactive_stop_idx - 1 ? '0.4' : '1'}; ${journeyRail(!!bottomInJourney, darkMode, !!journeyRange)}`}
										></div>
									{/if}

									<!-- Dot -->
									{#if journeyRange}
                                        <span class="z-10 mt-1 h-2 w-2 rounded-full border-2" style={`border-color: ${inJourney ? (darkMode ? '#fff' : '#000') : (darkMode ? '#6b7280' : '#9ca3af')}; background-color: ${journeyEndpoint ? (darkMode ? '#fff' : '#000') : (darkMode ? '#111827' : '#fff')};`}></span>
                                    {:else if is_at_station && i == current_at_stop_idx_store}
										<div
											class={isCancelledStop
											? 'z-20 w-3 h-3 mt-1 rounded-full animate-pulse border-2 border-red-600 dark:border-red-500'
											: 'z-20 w-3 h-3 mt-1 rounded-full animate-pulse'}
											style={`background-color: ${trip_data.color};`}
										></div>
									{:else}
										<div
											class={isCancelledStop
												? 'z-10 w-2 h-2 mt-1 rounded-full border-2 border-red-600 dark:border-red-500 bg-white dark:bg-gray-800'
												: 'bg-gray-800 dark:bg-gray-300 z-10 w-2 h-2 mt-1 rounded-full border-1 bg-white dark:bg-gray-800'}
											style={` box-shadow: 0 0 0 2px ${darkMode ? '#114' : '#fff'};`}
										></div>
									{/if}

									<!-- Interpolated Moving Dot -->
									{#if !is_at_station && i == moving_dot_segment_idx}
										<div
											class="absolute z-50 w-3 h-3 rounded-full animate-pulse"
											style={`background-color: ${isDashedBottomLine ? (darkMode ? '#ef4444' : '#dc2626') : trip_data.color}; top: calc(${moving_dot_progress * 100}% + 0.25rem); left: 50%; transform: translateX(-50%);`}
										></div>
									{/if}
								</div>
							</td>

							<!-- Content Column -->
							<td class="align-top pb-6 pl-4 {!journeyRange && i <= last_inactive_stop_idx ? 'opacity-60' : ''}">
								<div class="flex flex-col">
									<!-- Header: Station Name + Platform -->
									<div class="flex flex-row justify-between items-start leading-none gap-2">
										<div class="journey-name text-charcoal dark:text-gray-200">
											{#if stoptime.name}
												<span
													on:click={() => {
														data_stack_store.update((x) => {
															x.push(
																new StackInterface(
																	new StopStack(trip_selected.chateau_id, stoptime.stop_id)
																)
															);
															return x;
														});
													}}
													class={`cursor-pointer hover:underline ${stop_id_to_alert_ids[stoptime.stop_id] ? 'text-[#F99C24]' : ''}`}
												>
													{tripStopDisplayName(stoptime.name)}
												</span>
											{/if}

											{#if stoptime.stop_id && show_gtfs_ids}
												<span class="font-mono opacity-80">{stoptime.stop_id}</span>
											{/if}
										</div>

										<!-- Platform -->
										{#if stoptime.rt_platform_string}
											<div class="text-xs flex gap-1 items-center whitespace-nowrap ml-auto">
												<span class="font-bold">
													{cleanPlatformName(stoptime.rt_platform_string)}
												</span>
											</div>
										{/if}
									</div>

									<!-- Details -->
									<div class="mt-1 text-sm">
										{#if stop_id_to_alert_ids[stoptime.stop_id]}
											<div class="mb-1 text-[#F99C24] flex items-center gap-1">
												<img src="/icons/service_alert.svg" alt="(i)" class="w-4 h-4" />
												<span>{$_('service_alert')}</span>
											</div>
										{/if}

										{#if stoptime.schedule_relationship == 1}
											<div class="mb-1 text-[#EF3841] flex items-center gap-1">
												<img src="/icons/cancellation.svg" alt="(i)" class="w-4 h-4" />
												<span>{$_('cancelled')}</span>
											</div>
										{/if}

										{#if cancellationTimeline.lastBoardableStopIndex === i}
											<div class="mb-1 text-red-600 dark:text-red-400 font-semibold">
												{$_('stop_only_to_exit')}
											</div>
										{/if}

										{#if stoptime.replaced_stop}
											<p class="text-xs text-gray-500">{$_('replaced_stop')}</p>
										{/if}

										{#if connectionKey && show_connections}
											<div class="flex flex-row flex-wrap gap-x-1 gap-y-1 mt-1">
												<ConsolidatedRouteList
													connections={stop_connections[connectionKey]}
													{darkMode}
												/>
											</div>
										{/if}

										{#if stoptime.code && show_stop_codes}
											<p class="text-xs text-gray-400 font-mono mt-1">{stoptime.code}</p>
										{/if}

										{#if !all_exact_stoptimes && stoptime.timepoint}
											<div class="text-xs inline-block align-middle mt-1 opacity-50">
												<TimelineClockOutline cssclass="h-3 w-3" />
											</div>
										{/if}
									</div>
								</div>
							</td>
						</tr>
					{/each}
				</table>
			{/if}
		</div>
		{#if show_scroll_button && !journeyRange}
			<button
				transition:fly={{ y: 20, duration: 250 }}
				on:click={() => scrollToCurrentStop('smooth')}
				class="absolute bottom-6 right-6 z-[99] p-3.5 rounded-full shadow-2xl hover:scale-110 active:scale-95 transition-all duration-300 border border-white/20 dark:border-black/20 flex items-center justify-center cursor-pointer group hover:brightness-110"
				style={`background-color: ${trip_data.color}; color: ${trip_data.text_color || '#ffffff'};`}
				title={$_('skip_to_current_trip', { default: 'Skip to current trip' })}
			>
				<span
					class="material-symbols-outlined transform group-hover:translate-y-0.5 transition-transform duration-200"
				>
					keyboard_arrow_down
				</span>
			</button>
		{/if}
	</div>
{/if}

<style>
    .journey-active { color: #000; }
    :global(.dark) .journey-active { color: #fff; }
    .journey-muted { color: #6b7280; }
    :global(.dark) .journey-muted { color: #9ca3af; }
    .journey-active .journey-name, .journey-active .journey-time,
    .journey-muted .journey-name, .journey-muted .journey-time,
    .journey-active .journey-name :global(span), .journey-muted .journey-name :global(span) { color: inherit; }
    :global(.dark) .journey-active .journey-name, :global(.dark) .journey-active .journey-time,
    :global(.dark) .journey-muted .journey-name, :global(.dark) .journey-muted .journey-time { color: inherit; }
    .journey-endpoint .journey-name { font-weight: 700; }
</style>
