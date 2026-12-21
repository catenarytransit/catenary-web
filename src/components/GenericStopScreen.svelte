<script lang="ts">
	import { flyToSearchLocation } from '$lib/features/map/flyToSearchLocation';
	import { onMount, onDestroy, tick } from 'svelte';
	import HomeButton from './SidebarParts/home_button.svelte';
	import FootpathDebugPanel from './FootpathDebugPanel.svelte';
	import { footpathDebugEnabled, loadFootpathDebugPreference, type DebugStop } from '$lib/features/directions/footpathDebug';
	let debugStop: DebugStop | null = null;
	import DirectionsActions from './DirectionsActions.svelte';
	import { writable, get } from 'svelte/store';
	import { timezone_to_locale } from './timezone_to_locale';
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
		show_osm_ids_store
	} from '../globalstores';
	import TimeDiff from './TimeDiff.svelte';
	import DelayDiff from './DelayDiff.svelte';
	import { locale, _ } from 'svelte-i18n';
	import Clock from './Clock.svelte';
	import StopScreenRow from './StopScreenRow.svelte';
	import DepartureRouteFilterRow from './DepartureRouteFilterRow.svelte';
	import { departureRouteFilters, departureRouteMode, matchesDepartureRouteFilters, routeFiltersEnabled } from '$lib/features/departures/routeFilters';
	import StationScreenTrainRow from './StationScreenTrainRow.svelte';
	import {
		SingleTrip,
		StackInterface,
		StopStack,
		OsmStationStack,
		NearbyDeparturesStack
	} from './stackenum';
	import { MTA_CHATEAU_ID, isSubwayRouteId } from '../utils/mta_subway_utils';
	import { IDFM_CHATEAU_ID, isRatpRoute } from '../utils/ratp_utils';
	import MtaBullet from './mtabullet.svelte';
	import { booleanPointInPolygon, point } from '@turf/turf';
	import RatpBullet from './ratpbullet.svelte';
	import DatePicker from './DatePicker.svelte';
	import ServiceAlerts from './serviceAlerts.svelte';
	import { isDepartureAlertVisible } from '$lib/features/departures/alertVisibility';
	import db_train_lookup from '../../src/fernverkehr_2026_train_lookup.json';

	export let preserveCamera = false;
	export let initial_is_now: boolean = true;
	export let initial_selected_unix_time: number = Date.now() / 1000;
	export let osm_id: string | null = null;
	export let chateau: string | null = null;

	let is_now = initial_is_now;
	let selected_unix_time = initial_selected_unix_time;

$: {
		const stack = get(data_stack_store);
		if (stack.length > 0) {
			let last = stack[stack.length - 1];
			if (
				last.data instanceof StopStack ||
				last.data instanceof OsmStationStack ||
				last.data instanceof NearbyDeparturesStack
			) {
				// ONLY trigger a global store update if the user actually changed the time
				if (last.data.is_now !== is_now || last.data.selected_unix_time !== selected_unix_time) {
					data_stack_store.update((s) => {
						let l = s[s.length - 1];
						if (
							l.data instanceof StopStack ||
							l.data instanceof OsmStationStack ||
							l.data instanceof NearbyDeparturesStack
						) {
							l.data.is_now = is_now;
							l.data.selected_unix_time = selected_unix_time;
						}
						return s;
					});
				}
			}
		}
	}

	export let buildUrl: (startSec: number, endSec: number) => string;
	onMount(() => { loadFootpathDebugPreference(); });
	export let key: any; // Unique identifier to trigger reset (e.g. stop_id or osm_id)

	// Optional display props - used as fallbacks when data_meta.primary is not available
	export let stationName: string | null = null;
	export let stationLat: number | null = null;
	export let stationLon: number | null = null;
	export let stationTimezone: string | null = null;

	import { recordStationVisit } from '$lib/features/search/public';

	let eurostyle_geojson: any = null;
	let is_inside_eurostyle: boolean = false;
	let switzerland_geojson: any = null;
	let is_inside_switzerland: boolean = false;

	let show_gtfs_ids = get(show_gtfs_ids_store);

	show_gtfs_ids_store.subscribe((value) => {
		show_gtfs_ids = value;
	});

	// ---------- Paging controls ----------
	const OVERLAP_SECONDS = 5 * 60; // small overlap to help dedupe across pages
	const PAGE_REFRESH_MS = 10000; // refresh each page every 10s
	const THRESHOLD_HIGH = 150; // many results → use 2h
	const THRESHOLD_LOW = 40; // sparse → use up to 24h

	// Keep pages and already loaded departures when navigating in either direction.
	let pages: Array<{
		id: string;
		startSec: number;
		endSec: number;
		refreshedAt: number;
		loading: boolean;
		error?: string;
	}> = [];

	// Event index with dedupe by newest page refresh
	type EventKey = string; // composed key
	let eventIndex: Map<EventKey, { event: any; pageId: string; refreshedAt: number }>; // merged
	let mergedEvents: any[] = [];

	// dynamic page size in hours (auto-tunes based on density)
	let currentPageHours = 1; // default page size
	let earlier_loading = false;
	let destroyed = false;
	onDestroy(() => { destroyed = true; });

	let refreshTimer: any;
	let lastShiftTime = Date.now();

	// Optimization: Yield to main thread to prevent blocking
	const yieldToMain = () => new Promise((resolve) => setTimeout(resolve, 0));

	let show_seconds = get(show_seconds_store);
	let locale_inside_component = get(locale);
	show_seconds_store.subscribe((value) => (show_seconds = value));

	let show_osm_ids = get(show_osm_ids_store);
	show_osm_ids_store.subscribe((value) => (show_osm_ids = value));

	// UI state
	let filtered_dates_to_events: Record<string, any[]> = {};
	let raw_grouped_events: Record<string, any[]> = {};
	let current_time = Date.now();
	let fly_to_already = false;
	let data_meta: any = null; // primary/routes/shapes merged from any page
	// Full-screen loading is only appropriate before the first successful response.
	let hasLoadedDepartures = false;
	let initialLoadError: string | null = null;

	// GTFS departures use primary; OSM departures return station metadata separately.
	$: displayName = data_meta?.primary?.stop_name ?? data_meta?.osm_station?.name ?? stationName ?? 'Loading...';
	$: displayLat = data_meta?.primary?.stop_lat ?? data_meta?.osm_station?.lat ?? stationLat;
	$: displayLon = data_meta?.primary?.stop_lon ?? data_meta?.osm_station?.lon ?? stationLon;
	$: knownTimezone = data_meta?.primary?.timezone || data_meta?.osm_station?.timezone || data_meta?.stops?.find((stop: any) => stop.timezone)?.timezone || stationTimezone || null;
	$: displayTimezone = knownTimezone ?? 'UTC';
	let show_arrivals_only = false; // Add missing state variable
	let hide_past_events = true;
	// Keep the displayed timetable stable until a newly selected time finishes loading.
	let visible_from_unix_time = initial_selected_unix_time;

	// Filters
	type Mode = 'rail' | 'rer' | 'transilien' | 'metro' | 'bus' | 'coach' | 'other';
	let active_tab: Mode = 'bus'; // default, will auto-correct
	let available_modes: Mode[] = [];

	function get_mode(
		chateau: string,
		route_type: number,
		shortName: string | null | undefined
	): Mode {
		// Use the same mode classification as the route filter row. In
		// particular, coach routes (200-209) are separate from local buses.
		return departureRouteMode(route_type);
	}

	$: regionId = (() => {
		if (chateau) return chateau;
		if (data_meta?.primary?.chateau_id) return data_meta.primary.chateau_id;
		if (data_meta?.primary?.chateau) return data_meta.primary.chateau;
		const chateaus = Object.keys(data_meta?.routes || {});
		if (chateaus.includes('deutschland') || chateaus.includes('schweiz') || chateaus.includes('trenord') || chateaus.includes('oebb~at')) return 'dach_lombardia';
		if (chateaus.includes('île~de~france~mobilités')) return 'île~de~france~mobilités';
		return chateaus[0] || null;
	})();

	const train_categories: Record<string, string[]> = {
		'île~de~france~mobilités': ['Grandes lignes', 'RER', 'Transilien'],
		dach_lombardia: ['ICE/TGV/RJX', 'IC/EC/RJ', 'IR/PE', 'RE/REX/RV', 'R/RB', 'S-Bahn', 'Other'],
	};

	let enabled_categories = new Set<string>();
	$: {
		if (regionId && train_categories[regionId]) {
			enabled_categories = new Set(train_categories[regionId]);
		} else {
			enabled_categories = new Set();
		}
	}

	let selected_routes = new Set<string>();
	$: route_filter_context = JSON.stringify([chateau, osm_id, key, active_tab]);
	$: if (route_filter_context) selected_routes = new Set();
	$: route_filters = departureRouteFilters(data_meta?.routes ?? {}, active_tab);
	$: route_filters_enabled = routeFiltersEnabled(
		route_filters, active_tab, Boolean(regionId && train_categories[regionId]),
		Boolean(data_meta?.routes?.nationalrailuk) || regionId === 'nationalrailuk'
	);
	$: {
		const validKeys = new Set(route_filters.map(filter => filter.key));
		const next = route_filters_enabled
			? new Set([...selected_routes].filter(key => validKeys.has(key)))
			: new Set<string>();
		if (next.size !== selected_routes.size) selected_routes = next;
	}

	function toggle_route(routeKey: string) {
		const next = new Set(selected_routes);
		if (next.has(routeKey)) next.delete(routeKey);
		else next.add(routeKey);
		selected_routes = next;
	}

	function toggle_category(cat: string) {
		if (enabled_categories.has(cat)) {
			enabled_categories.delete(cat);
		} else {
			enabled_categories.add(cat);
		}
		enabled_categories = enabled_categories; // trigger reactivity
	}

	function get_train_category(
		regionId: string,
		shortName: string | null | undefined,
		routeType: number,
		event?: any,
		routeDef?: any
	): string {
		let sn = (shortName || '').toUpperCase().trim();
		
		if (regionId === 'dach_lombardia' && event && routeDef) {
			const agencyId = routeDef.agency_id;
			const is_db_fernverkehr = event.chateau === 'deutschland' && agencyId && ['12681', '13557', '10918'].includes(agencyId.toString());
			if (is_db_fernverkehr) {
				const trip_short_name_no_zeros = event.trip_short_name ? event.trip_short_name.replace(/^0+/, '') : null;
				const db_train_data = trip_short_name_no_zeros ? (db_train_lookup as Record<string, any[]>)[trip_short_name_no_zeros] : null;
				const db_display_name = db_train_data ? db_train_data[0].display_name : event.trip_short_name;
				if (db_display_name) {
					sn = db_display_name.toUpperCase().trim();
				}
			}
			if(event.chateau === 'oebb~at') {
				sn = event.trip_short_name;
			}
			// We have no way of distinguishing Trenitalia routes
			// and they might accidentally start with a valid train category
			if(event.chateau === 'trenitalia') {
				return 'Other';
			}
		}

		if (regionId === 'île~de~france~mobilités' && event.chateau === 'île~de~france~mobilités') {
			if (['A', 'B', 'C', 'D', 'E'].includes(sn)) {
				return 'RER';
			}
			if (['H', 'J', 'K', 'L', 'N', 'P', 'R', 'U', 'V'].includes(sn)) {
				return 'Transilien';
			}
			return 'Grandes lignes';
		}
		if (regionId === 'dach_lombardia') {
			if (sn.startsWith('S')) {
				return 'S-Bahn';
			}
			if (sn.startsWith('ICE') || sn.startsWith('TGV') || sn.startsWith('RJX') || sn.startsWith('ECE')) {
				return 'ICE/TGV/RJX';
			}
			if (sn.startsWith('IC') || sn.startsWith('EC') || sn.startsWith('RJ') || sn.startsWith('WB') || sn.startsWith('FLX')) {
				// WB is Westbahn of Austria
				// FLX is Flixtrain
				return 'IC/EC/RJ';
			}
			if (sn.startsWith('IR') || sn.startsWith('PE') || sn.startsWith('IRE') || sn.startsWith('CJX')) {
				// CJX is Cityjet-Express of ÖBB
				return 'IR/PE';
			}
			if (sn.startsWith('RE') || sn.startsWith('RV') || sn.startsWith('MEX') || sn.startsWith('FEX')) {
				// MEX is Metropolexpress of Baden-Württemberg
				// FEX is Flughafen-Express
				return 'RE/REX/RV';
			}
			if (sn.startsWith('R')) {
				return 'R/RB';
			}
			return 'Other';
		}
		return 'Other';
	}

	$: {
		const modes = new Set<Mode>();
		// Scan all events (mergedEvents contains everything we know about on this page)
		// We should also check data_meta? No, mergedEvents is what defines the "content" we are filtering.
		// If we load more pages, mergedEvents grows, modes might appear.
		for (const ev of mergedEvents) {
			const routeDef = data_meta?.routes?.[ev.chateau]?.[ev.route_id];
			const rType = routeDef?.route_type ?? ev.route_type ?? 3;
			const shortName = routeDef?.short_name;
			modes.add(get_mode(ev.chateau, rType, shortName));
		}

		// Stable order
		const order: Mode[] = ['rail', 'rer', 'transilien', 'metro', 'bus', 'coach', 'other'];
		available_modes = order.filter((m) => modes.has(m));

		// Auto-select tab logic
		if (available_modes.length > 0) {
			// If current tab is not available, switch to first available
			if (!available_modes.includes(active_tab)) {
				active_tab = available_modes[0];
			}
		}
	}

	// Pre-filter events by mode and arrivals_only — computed once reactively
	$: filtered_dates_to_events = (() => {
		const result: Record<string, any[]> = {};

		// hide anything behind 1 min
		let cutoff_time = hide_past_events
			? (is_now ? Date.now() / 1000 : visible_from_unix_time) - 1 * 60
			: 0;

		for (const [date_code, events] of Object.entries(raw_grouped_events)) {
			const filtered = events.filter((event) => {
				// Arrivals filter
				if (event.last_stop && !show_arrivals_only) return false;

				// Mode filter
				if (available_modes.length > 1) {
					const routeDef = data_meta?.routes?.[event.chateau]?.[event.route_id];
					const rType = routeDef?.route_type ?? event.route_type ?? 3;
					const shortName = routeDef?.short_name;
					if (get_mode(event.chateau, rType, shortName) !== active_tab) return false;
				}

				if (route_filters_enabled && !matchesDepartureRouteFilters(
					event.chateau, event.route_id, selected_routes, route_filters
				)) return false;

				// Train Category filter
				if (active_tab === 'rail' && regionId && train_categories[regionId]) {
					const routeDef = data_meta?.routes?.[event.chateau]?.[event.route_id];
					const rType = routeDef?.route_type ?? event.route_type ?? 3;
					const shortName = routeDef?.short_name;
					const cat = get_train_category(regionId, shortName, rType, event, routeDef);
					if (!enabled_categories.has(cat)) return false;
				}

				if (hide_past_events) {
					const event_time =
						event.realtime_departure ??
						event.realtime_arrival ??
						event.scheduled_departure ??
						event.scheduled_arrival ??
						0;
					if (event_time < cutoff_time) return false;
				}

				return true;
			});

			if (filtered.length > 0) {
				result[date_code] = filtered;
			}
		}
		return result;
	})();

	function resetState(clearMeta = true) {
		// clear paging and data when stop changes
		pages = [];
		eventIndex = new Map();
		mergedEvents = [];
		filtered_dates_to_events = {};
		raw_grouped_events = {};
		hasLoadedDepartures = false;
		initialLoadError = null;
		hide_past_events = true;
		visible_from_unix_time = selected_unix_time;
		alerts_expanded = false;
		lastShiftTime = Date.now();
		if (clearMeta) {
			data_meta = null;
			fly_to_already = false;
		}
		currentPageHours = 1;
	}

	function pageIdFor(startSec: number, endSec: number) {
		return `${startSec}-${endSec}`;
	}

	// buildUrl is now a prop

	function chooseNextPageHours(count: number): number {
		if (count === 0) {
			const next = currentPageHours * 2;
			return Math.min(24, next);
		}
		return 1;
	}

	function composeEventKey(ev: any): EventKey {
		// Include chateau, trip, stop, service_date, and a stable schedule time fallback
		const sched = ev.scheduled_departure ?? ev.scheduled_arrival ?? 0;
		return `${ev.chateau}|${ev.trip_id}|${ev.stop_id}|${ev.service_date}|${sched}`;
	}

	function entityMatchesEvent(entity: any, event: any) {
		if (entity.route_id && entity.route_id !== event.route_id) return false;
		if (entity.trip?.trip_id && entity.trip.trip_id !== event.trip_id) return false;
		if (entity.stop_id && entity.stop_id !== event.stop_id) return false;
		return true;
	}

	function alertMatchesEvent(alert: any, event: any) {
		return alert.informed_entity?.some((entity: any) => entityMatchesEvent(entity, event));
	}

	$: alertsByEventKey = (() => {
		const result: Record<string, any[]> = {};

		for (const event of mergedEvents) {
			const key = composeEventKey(event);
			const chateauAlerts = data_meta?.alerts?.[event.chateau] ?? {};
			const matches = Object.values(chateauAlerts).filter((alert: any) =>
				alertMatchesEvent(alert, event)
			);

			if (matches.length > 0) result[key] = matches;
		}

		return result;
	})();

	$: nonTripSpecificAlerts = (() => {
		if (!data_meta?.alerts) return {};
		const filtered: Record<string, Record<string, any>> = {};
		for (const [chateau, chateau_alerts] of Object.entries(data_meta.alerts)) {
			const activeMap: Record<string, any> = {};
			for (const [alert_id, alert] of Object.entries(chateau_alerts as Record<string, any>)) {
				const isTripSpecific =
					alert.informed_entity &&
					alert.informed_entity.length > 0 &&
					alert.informed_entity.every((entity: any) => entity.trip?.trip_id);
				if (!isTripSpecific) {
					activeMap[alert_id] = alert;
				}
			}
			if (Object.keys(activeMap).length > 0) {
				filtered[chateau] = activeMap;
			}
		}
		return filtered;
	})();

	let alerts_expanded = false;

	$: stationWideAlertCount = (() => {
		if (!nonTripSpecificAlerts) return 0;
		let count = 0;
		for (const chateau_alerts of Object.values(nonTripSpecificAlerts)) {
			for (const alert of Object.values(chateau_alerts as any)) {
				const isSpecific = alert.informed_entity?.some(
					(entity: any) => entity.route_id || entity.trip?.trip_id
				);
				if (!isSpecific) {
					count++;
				}
			}
		}
		return count;
	})();

	async function mergePageEvents(pageId: string, incoming: any[], refreshedAt: number) {
		// Optimization: Chunk the indexing loop
		const CHUNK_SIZE = 500;
		for (let i = 0; i < incoming.length; i += CHUNK_SIZE) {
			const chunk = incoming.slice(i, i + CHUNK_SIZE);
			for (const ev of chunk) {
				const key = composeEventKey(ev);
				const existing = eventIndex.get(key);
				if (!existing || refreshedAt > existing.refreshedAt) {
					eventIndex.set(key, { event: ev, pageId, refreshedAt });
				}
			}
			if (incoming.length > CHUNK_SIZE) await yieldToMain();
		}

		// Remove any stale events for this pageId that weren't in the incoming chunk,
		// without discarding results from overlapping, independently fetched pages
		const incomingKeys = new Set(incoming.map((ev) => composeEventKey(ev)));
		for (const [key, value] of eventIndex.entries()) {
			let shouldPrune = false;
			if (value.pageId === pageId && !incomingKeys.has(key)) {
				shouldPrune = true;
			}
			if (shouldPrune) {
				eventIndex.delete(key);
			}
		}

		// Rebuild merged list sorted by primary time key (RT first, then scheduled)
		// Convert to array first
		const allEvents = Array.from(eventIndex.values()).map((v) => v.event);

		// Sort
		allEvents.sort((a, b) => {
			const ta =
				a.realtime_departure ??
				a.realtime_arrival ??
				a.scheduled_departure ??
				a.scheduled_arrival ??
				0;
			const tb =
				b.realtime_departure ??
				b.realtime_arrival ??
				b.scheduled_departure ??
				b.scheduled_arrival ??
				0;
			return ta - tb;
		});

		mergedEvents = allEvents;

		await yieldToMain();

		// Group by YYYY-MM-DD (CA locale) in stop timezone
		const grouped: Record<string, any[]> = {};
		for (let i = 0; i < mergedEvents.length; i += CHUNK_SIZE) {
			const chunk = mergedEvents.slice(i, i + CHUNK_SIZE);
			for (const ev of chunk) {
				const tz =
					data_meta?.primary?.timezone ??
					data_meta?.osm_station?.timezone ??
					data_meta?.stops?.find((stop: any) => stop.timezone)?.timezone ??
					stationTimezone ??
					'UTC';
				const stamp =
					(ev.realtime_departure ||
						ev.realtime_arrival ||
						ev.scheduled_departure ||
						ev.scheduled_arrival) * 1000;
				const code = new Date(stamp).toLocaleDateString('en-CA', tz ? { timeZone: tz } : undefined);
				if (!grouped[code]) grouped[code] = [];
				grouped[code].push(ev);
			}
			// Only yield if we actually have a significant amount of data to process
			if (mergedEvents.length > CHUNK_SIZE) await yieldToMain();
		}
		raw_grouped_events = grouped;
		console.log('Updated raw_grouped_events', Object.keys(grouped).length);
	}

	async function doFetch(
		startSec: number,
		endSec: number,
		page?: { id: string; loading: boolean; refreshedAt: number; error?: string },
		prepend = false
	): Promise<boolean> {
		const id = page?.id ?? pageIdFor(startSec, endSec);
		if (page) {
			page.loading = true;
			page.error = undefined;
			pages = [...pages];
		}

		try {
			console.log(`Fetching ${id} range ${startSec}-${endSec}`);
			const resp = await fetch(buildUrl(startSec, endSec), { mode: 'cors' });
			// An error payload must not be mistaken for an empty timetable and erase existing rows.
			if (!resp.ok) throw new Error(`Departure request failed (${resp.status})`);
			// Optimization: Use native json() parser
			const data = await resp.json();
			if (destroyed) return false;
			console.log(`Fetch ${id} returned items:`, data.events?.length);

			if (data.redirect_to_osm_station_id) {
				data_stack_store.update((stack) => {
					if (stack.length > 0) {
						let last = stack[stack.length - 1];
						if (last.data instanceof OsmStationStack) {
							stack[stack.length - 1] = new StackInterface(
								new OsmStationStack(
									String(data.redirect_to_osm_station_id),
									last.data.name,
									last.data.mode_type,
									last.data.lat,
									last.data.lon,
									last.data.is_now,
									last.data.selected_unix_time
								),
								last.openedFromMap
							);
						}
					}
					return stack;
				});
				return false;
			}

			if (!Array.isArray(data.events)) {
				throw new Error('Departure response is missing an events array');
			}

			let shouldPrimeMap = false;

			// Establish/merge meta (primary/routes/shapes) — keep latest
			if (!data_meta) {
				data_meta = data;
				shouldPrimeMap = true;
			} else {
				// Optimization: reduce object spread garbage
				if (!data_meta.routes) data_meta.routes = {};
				if (data.routes) {
					for (const [chateau, routes] of Object.entries(data.routes)) {
						if (!data_meta.routes[chateau]) data_meta.routes[chateau] = {};
						Object.assign(data_meta.routes[chateau], routes);
					}
				}

				if (!data_meta.shapes) data_meta.shapes = {};
				if (data.shapes) {
					for (const [chateau, shapes] of Object.entries(data.shapes)) {
						if (!data_meta.shapes[chateau]) data_meta.shapes[chateau] = {};
						Object.assign(data_meta.shapes[chateau], shapes);
					}
				}
				if (!data_meta.primary && data.primary) data_meta.primary = data.primary;
				if (!data_meta.osm_station && data.osm_station) data_meta.osm_station = data.osm_station;
				if (!data_meta.primary?.timezone && data.primary?.timezone) data_meta.primary = { ...data_meta.primary, timezone: data.primary.timezone };
				if (!data_meta.stops?.some((stop: any) => stop.timezone) && data.stops?.length) data_meta.stops = data.stops;

				// Force reactivity
				data_meta = data_meta;
			}

			if (data_meta) {
				recordStationVisit(data_meta, key, stationName, stationLat, stationLon);
			}

			// Yield after parsing and meta merge
			await yieldToMain();
			if (destroyed) return false;

			const refreshedAt = Date.now();

			const events = (data.events || []) as any[];

			// Fix for OSM station data: sometimes it marks everything as last_stop
			// If we have a departure time, it's definitely not a last stop for the purpose of this screen
			for (const ev of events) {
				if (ev.last_stop && (ev.scheduled_departure || ev.realtime_departure)) {
					ev.last_stop = false;
				}
			}

			// mergePageEvents is now async
			const restoreScroll = prepend ? captureScrollAnchor() : undefined;
			await mergePageEvents(id, events, refreshedAt);
			if (destroyed) return false;
			if (prepend) hide_past_events = false;
			if (page) page.refreshedAt = refreshedAt;
			hasLoadedDepartures = true;
			initialLoadError = null;
			if (page) {
				page.loading = false;
				pages = [...pages];
			}

			// Auto-tune next page size by density (only if it's a primary page fetch)
			if (page) {
				currentPageHours = chooseNextPageHours(events.length);
			}

			await tick();
			if (destroyed) return false;
			restoreScroll?.();

			if (shouldPrimeMap) {
				setTimeout(() => primeMapContextFromMeta(), 0);
			}

			// Only check for more if this was a driven fetch (page exists) and not a background refresh
			if (page && !prepend) {
				checkIfMoreNeeded(events.length === 0);
			}
			return true;
		} catch (e) {
			if (page) {
				page.error = (e as Error).message;
				page.loading = false;
				if (!hasLoadedDepartures) initialLoadError = page.error;
			} else {
				console.warn('Background refresh failed', e);
			}
			return false;
		} finally {
			if (page && !destroyed) {
				page.loading = false;
				pages = [...pages];
			}
		}
	}

	async function fetchPage(startSec: number, endSec: number, prepend = false) {
		const id = pageIdFor(startSec, endSec);
		let page = pages.find((p) => p.id === id);
		if (page?.loading) return false;
		if (!page) {
			page = { id, startSec, endSec, refreshedAt: 0, loading: false };
			pages = [...pages, page];
		}
		const ok = await doFetch(startSec, endSec, page, prepend);
		if (!ok && !destroyed) pages = pages.filter((p) => p !== page || p.refreshedAt > 0);
		return ok;
	}

	async function refreshAllPages() {
		if (destroyed || pages.length === 0 || earlier_loading || pages.some((p) => p.loading)) return;

		// Keep historical pages pinned while browsing earlier departures.
		if (is_now && hide_past_events) {
			const nowMs = Date.now();
			const elapsedSec = Math.floor((nowMs - lastShiftTime) / 1000);
			if (elapsedSec >= 60) {
				pages = pages.map((p) => {
					const newStart = p.startSec + elapsedSec;
					const newEnd = p.endSec + elapsedSec;
					return {
						...p,
						startSec: newStart,
						endSec: newEnd,
						id: pageIdFor(newStart, newEnd)
					};
				});
				lastShiftTime = nowMs;

				// Prune eventIndex: remove events that are completely outside the new page ranges
				const minStart = Math.min(...pages.map((p) => p.startSec));
				const maxEnd = Math.max(...pages.map((p) => p.endSec));
				for (const [key, value] of eventIndex.entries()) {
					const ev = value.event;
					const eventTime =
						ev.realtime_departure ??
						ev.realtime_arrival ??
						ev.scheduled_departure ??
						ev.scheduled_arrival ??
						0;
					if (eventTime < minStart || eventTime > maxEnd) {
						eventIndex.delete(key);
					}
				}
			}
		}

		// Sort by startSec
		const sorted = [...pages].sort((a, b) => a.startSec - b.startSec);

		// Merge contiguous or overlapping intervals
		const merged: { start: number; end: number }[] = [];
		if (sorted.length > 0) {
			let current = { start: sorted[0].startSec, end: sorted[0].endSec };

			for (let i = 1; i < sorted.length; i++) {
				const p = sorted[i];
				// If overlap or adjacent (allowing small gaps? No, strictly contiguous/overlap)
				// We definitely want to merge if they overlap.
				if (p.startSec <= current.end) {
					current.end = Math.max(current.end, p.endSec);
				} else {
					merged.push(current);
					current = { start: p.startSec, end: p.endSec };
				}
			}
			merged.push(current);
		}

		// Execute merged fetches
		// We don't pass a 'page' object, so these are silent background updates
		await Promise.all(merged.map((m) => doFetch(m.start, m.end)));
	}

	function primeMapContextFromMeta() {
		const global_map_pointer = get(map_pointer_store);
		if (!global_map_pointer || displayLat == null || displayLon == null) return;

		if (!fly_to_already && !preserveCamera) {
			flyToSearchLocation(global_map_pointer, [displayLon, displayLat], 14);
			fly_to_already = true;
		}

		global_map_pointer.getSource('redpin')?.setData({
			type: 'FeatureCollection',
			features: [
				{
					type: 'Feature',
					properties: {},
					geometry: {
						coordinates: [displayLon, displayLat],
						type: 'Point'
					}
				}
			]
		});

		global_map_pointer.getSource('transit_shape_context_for_stop')?.setData({
			type: 'FeatureCollection',
			features: []
		});
		global_map_pointer
			.getSource('transit_shape_context')
			?.setData({ type: 'FeatureCollection', features: [] });
		global_map_pointer
			.getSource('stops_context')
			?.setData({ type: 'FeatureCollection', features: [] });
	}

	async function loadInitialPages() {
		const baseTime = is_now ? Math.floor(Date.now() / 1000) : selected_unix_time;
		// Start a little bit in the past for continuity if is_now, otherwise exactly at the picked baseTime
		const start = is_now ? Math.floor(baseTime) - 30 * 60 : Math.floor(baseTime);
		const end = start + currentPageHours * 3600;
		await fetchPage(start, end);
	}

	async function loadNextPage() {
		if (destroyed || earlier_loading || pages.some((p) => p.loading)) return;
		if (pages.length === 0) return loadInitialPages();
		// find max endSec among pages
		let maxEnd = Math.max(...pages.map((p) => p.endSec));
		const start = maxEnd - OVERLAP_SECONDS; // overlap to dedupe
		const end = start + currentPageHours * 3600;
		await fetchPage(start, end);
	}

	function captureScrollAnchor(): (() => void) | undefined {
		const container = scrollContainer;
		if (!container) return;
		const bounds = container.getBoundingClientRect();
		const row = Array.from(container.querySelectorAll('tr, [data-departure-row]')).find((element) => {
			const rect = element.getBoundingClientRect();
			return rect.bottom > bounds.top && rect.top < bounds.bottom;
		});
		if (!row) return;
		const top = row.getBoundingClientRect().top - bounds.top;
		return () => {
			if (scrollContainer !== container || !container.contains(row)) return;
			container.scrollTop += row.getBoundingClientRect().top - container.getBoundingClientRect().top - top;
		};
	}

	async function loadEarlier() {
		if (!scrollContainer || pages.length === 0 || earlier_loading || pages.some((p) => p.loading)) return;

		const earliestStart = Math.min(...pages.map((p) => p.startSec));
		const newStart = Math.max(0, earliestStart - 3600);
		if (newStart === earliestStart) return;

		// Earlier is pagination, not a change of selected time or navigation state.
		earlier_loading = true;
		try {
			await fetchPage(newStart, earliestStart, true);
		} finally {
			earlier_loading = false;
		}
	}

	async function handleTimeSelectorChange() {
		const targetTimeSec = is_now ? Math.floor(Date.now() / 1000) : selected_unix_time;
		if (!Number.isFinite(targetTimeSec)) return;

		// Selecting a different time must never clear the station header or metadata.
		// Preserve existing rows until new data arrives; then apply the new cutoff.
		if (pages.length === 0) {
			await loadInitialPages();
			hide_past_events = true;
			visible_from_unix_time = targetTimeSec;
			return;
		}

		const earliestStart = Math.min(...pages.map((p) => p.startSec));
		const latestEnd = Math.max(...pages.map((p) => p.endSec));

		if (targetTimeSec < earliestStart) {
			const newStart = Math.max(0, Math.floor(targetTimeSec));
			if (newStart >= earliestStart) return;
			const beforeHeight = scrollContainer?.scrollHeight ?? 0;
			const beforeTop = scrollContainer?.scrollTop ?? 0;
			earlier_loading = true;
			try {
				await fetchPage(newStart, earliestStart);
				visible_from_unix_time = targetTimeSec;
				hide_past_events = true;
				await tick();
				if (scrollContainer) {
					scrollContainer.scrollTop = beforeTop + scrollContainer.scrollHeight - beforeHeight;
				}
			} finally {
				earlier_loading = false;
			}
		} else if (targetTimeSec >= latestEnd) {
			const newStart = Math.max(0, latestEnd - OVERLAP_SECONDS);
			const newEnd = Math.floor(targetTimeSec) + currentPageHours * 3600;
			if (newStart < newEnd) await fetchPage(newStart, newEnd);
			visible_from_unix_time = targetTimeSec;
			hide_past_events = true;
		} else {
			// The chosen interval is already cached; no request or full-panel reset.
			visible_from_unix_time = targetTimeSec;
			hide_past_events = true;
		}
	}

	// Infinite scroll detection
	let scrollContainer: HTMLDivElement;
	function onScroll(e: Event) {
		const el = e.currentTarget as HTMLDivElement;
		if (!el) return;
		const nearBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 300; // 300px buffer
		if (nearBottom) {
			loadNextPage();
		}
	}

	function checkIfMoreNeeded(isEmpty: boolean) {
		if (!scrollContainer) return;

		// Safety check to prevent runaway parallel fetches or infinite recursion
		if (pages.some((p) => p.loading)) return;

		// If empty or bottom is visible (content height <= client height + tiny buffer), load more
		// We use a small buffer for "visible bottom"
		const bottomVisible = scrollContainer.scrollHeight <= scrollContainer.clientHeight + 50;
		if (isEmpty || bottomVisible) {
			// Avoid infinite loop if we keep getting empty pages forever?
			// The user said "If there are none... load the next hour".
			// We can assume eventual consistency or the user accepts the risk/behavior.
			// But maybe we should check if we are already loading another page?
			// fetchPage sets page.loading=false before calling this.

			// To be safe, maybe limit how far ahead we look?
			// But for now, I will implement exactly as requested.

			// We need to verify we aren't already loading the *next* page.
			// loadNextPage checks pages logic.

			// We delay slightly to ensure UI is stable
			setTimeout(() => {
				// Re-check
				if (!destroyed && scrollContainer && (scrollContainer.scrollHeight <= scrollContainer.clientHeight + 50 || isEmpty)) {
					loadNextPage();
				}
			}, 100);
		}
	}

	// React to input changes
	$: if (key) {
		resetState(true);
		loadInitialPages();
	}

	function checkEurostyle(lat: number | null, lng: number | null) {
		if (!eurostyle_geojson || lat == null || lng == null) return;
		try {
			const pt = point([lng, lat]);
			let inside = false;
			for (const feature of eurostyle_geojson.features) {
				if (booleanPointInPolygon(pt, feature)) {
					inside = true;
					break;
				}
			}
			is_inside_eurostyle = inside;
		} catch (e) {
			console.error('Error checking eurostyle inclusion', e);
		}
	}

	function checkSwitzerland(lat: number | null, lng: number | null) {
		if (!switzerland_geojson || lat == null || lng == null) return;
		try {
			const pt = point([lng, lat]);
			let inside = false;
			for (const feature of switzerland_geojson.features) {
				if (booleanPointInPolygon(pt, feature)) {
					inside = true;
					break;
				}
			}
			is_inside_switzerland = inside;
		} catch (e) {
			console.error('Error checking switzerland inclusion', e);
		}
	}

	$: {
		checkEurostyle(displayLat, displayLon);
		checkSwitzerland(displayLat, displayLon);
	}

	onMount(() => {
		current_time = Date.now();
		const tick = setInterval(() => (current_time = Date.now()), 500);

		fetch('/eurostyle-ui-rail.geojson')
			.then((res) => res.json())
			.then((data) => {
				eurostyle_geojson = data;
				checkEurostyle(displayLat, displayLon);
			})
			.catch((e) => console.error('Failed to load eurostyle geojson', e));

		fetch('/switzerland.geojson')
			.then((res) => res.json())
			.then((data) => {
				switzerland_geojson = data;
				checkSwitzerland(displayLat, displayLon);
			})
			.catch((e) => console.error('Failed to load switzerland geojson', e));

		const map = get(map_pointer_store);

		// Start global refresher
		refreshTimer = setInterval(refreshAllPages, PAGE_REFRESH_MS);

		return () => {
			clearInterval(tick);
			clearInterval(refreshTimer);
			const global_map_pointer = get(map_pointer_store);
			global_map_pointer?.getSource('redpin')?.setData({ type: 'FeatureCollection', features: [] });

			if (global_map_pointer) {
				global_map_pointer
					.getSource('transit_shape_context_for_stop')
					?.setData({ type: 'FeatureCollection', features: [] });
				global_map_pointer
					.getSource('transit_shape_context')
					?.setData({ type: 'FeatureCollection', features: [] });
				global_map_pointer
					.getSource('stops_context')
					?.setData({ type: 'FeatureCollection', features: [] });
			}
		};
	});
</script>
{#if $footpathDebugEnabled && debugStop}<div class="catenary-scroll sticky top-0 z-50 max-h-[45vh] overflow-y-auto"><FootpathDebugPanel stop={debugStop} onClose={() => { debugStop = null; }} /></div>{/if}

<div class="h-full flex flex-col">
	<HomeButton />
	{#if data_meta || (stationName && stationLat != null && stationLon != null)}
		<div class="flex flex-col border-b border-gray-200 dark:border-gray-700 pb-0 pr-2">
			<div class="flex flex-row ml-1 items-baseline">
				<h2 class="text-lg font-bold">{displayName}</h2>
				<p class="ml-auto align-middle">
					{#if knownTimezone}
						<Clock time_seconds={current_time / 1000} show_seconds={true} timezone={displayTimezone} />
					{/if}
				</p>
			</div>
			{#if $footpathDebugEnabled && typeof displayLat === 'number' && typeof displayLon === 'number'}<button type="button" class="rounded-lg border border-amber-600 px-2 py-1 text-xs text-amber-700 dark:text-amber-300" on:click={() => { debugStop = { name: displayName, lat: displayLat, lon: displayLon }; }}>Inspect footpaths</button>{/if}
			<DirectionsActions name={displayName} lat={displayLat} lon={displayLon} kind={osm_id ? 'station' : 'stop'} locationKey={osm_id ? 'station:' + osm_id : 'stop:' + chateau + ':' + key} />
			<p class="text-sm ml-1 mb-0">
				{knownTimezone ?? ''}
				{#if osm_id && show_osm_ids}
					<span class="font-mono text-xs dark:text-gray-400 text-gray-500 ml-2"
						>osm id: {osm_id}</span
					>
				{/if}
			</p>

			{#if stationWideAlertCount > 0}
				<button
					class="mx-1 mt-2 mb-2 grid grid-cols-[24px_1fr_auto] gap-2 items-center border-l-2 border-amber-500 py-1 text-left text-sm cursor-pointer"
					on:click={() => (alerts_expanded = true)}
				>
					<img src="/icons/service_alert.svg" alt="" class="w-4 h-4" />
					<span>{stationWideAlertCount} station advisories</span>
					<span class="text-xs opacity-70">Details</span>
				</button>
			{/if}
		</div>

		{#if alerts_expanded}
			<!-- Full alerts view taking over the entire content area -->
			<div class="flex flex-col flex-1 overflow-hidden p-2">
				<div class="flex flex-row items-center mb-3">
					<button
						class="flex items-center text-sm font-semibold text-seashore dark:text-seashoredark hover:underline cursor-pointer"
						on:click={() => (alerts_expanded = false)}
					>
						<span class="material-symbols-outlined mr-1 align-middle">arrow_back</span>
						<span>{$_('back_to_departures', { default: 'Back to departures' })}</span>
					</button>
				</div>
				<div class="catenary-scroll overflow-y-auto flex-1 pb-64 pr-2">
					{#if nonTripSpecificAlerts}
						{#each Object.entries(nonTripSpecificAlerts) as [chateau, chateau_alerts]}
							<div class="mt-2 mb-4">
								<h3
									class="text-sm font-semibold text-gray-500 dark:text-gray-400 mb-1 ml-1 uppercase font-mono"
								>
									{chateau}
								</h3>
								<ServiceAlerts
									alerts={chateau_alerts}
									default_tz={displayTimezone}
									{chateau}
									expanded={true}
								/>
							</div>
						{/each}
					{/if}
				</div>
			</div>
		{:else}
			<div class="flex flex-col border-b border-gray-200 dark:border-gray-700 pb-0 pr-2">
				<div class="ml-1 mb-3">
					<DatePicker
						bind:unixTime={selected_unix_time}
						bind:isNow={is_now}
						timezone={displayTimezone}
						showTimezone={false}
						on:change={handleTimeSelectorChange}
					/>
				</div>

				{#if available_modes.length > 1}
					<div
						class="flex flex-row flex-wrap gap-2 ml-1 mb-2 items-center border-b border-gray-200 dark:border-gray-700 w-full"
					>
						{#each available_modes as mode}
							{#if mode === 'rail'}
								<button
									class={`px-4 py-2 text-sm font-medium border-b-2 transition-colors flex items-center gap-2 ${active_tab === 'rail' ? 'border-blue-500 text-blue-600 dark:text-blue-400' : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300'}`}
									on:click={() => (active_tab = 'rail')}
								>
									<span aria-hidden="true" class="w-5 h-5 shrink-0 bg-current" style="mask: url('/icons/train-right-fill-color.svg') center / contain no-repeat; -webkit-mask: url('/icons/train-right-fill-color.svg') center / contain no-repeat;"></span>
									{$_('headingIntercityRail')}
								</button>
							{:else if mode === 'rer'}
								<button
									class={`px-4 py-2 text-sm font-medium border-b-2 transition-colors flex items-center gap-2 ${active_tab === 'rer' ? 'border-blue-500 text-blue-600 dark:text-blue-400' : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300'}`}
									on:click={() => (active_tab = 'rer')}
								>
									<span aria-hidden="true" class="w-5 h-5 shrink-0 bg-current" style="mask: url('/icons/train-right-fill-color.svg') center / contain no-repeat; -webkit-mask: url('/icons/train-right-fill-color.svg') center / contain no-repeat;"></span>
									RER
								</button>
							{:else if mode === 'transilien'}
								<button
									class={`px-4 py-2 text-sm font-medium border-b-2 transition-colors flex items-center gap-2 ${active_tab === 'transilien' ? 'border-blue-500 text-blue-600 dark:text-blue-400' : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300'}`}
									on:click={() => (active_tab = 'transilien')}
								>
									<span aria-hidden="true" class="w-5 h-5 shrink-0 bg-current" style="mask: url('/icons/train-right-fill-color.svg') center / contain no-repeat; -webkit-mask: url('/icons/train-right-fill-color.svg') center / contain no-repeat;"></span>
									Transilien
								</button>
							{:else if mode === 'metro'}
								<button
									class={`px-4 py-2 text-sm font-medium border-b-2 transition-colors flex items-center gap-2 ${active_tab === 'metro' ? 'border-blue-500 text-blue-600 dark:text-blue-400' : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300'}`}
									on:click={() => (active_tab = 'metro')}
								>
									<span aria-hidden="true" class="w-5 h-5 shrink-0 bg-current" style="mask: url('/icons/tram-right-fill-color.svg') center / contain no-repeat; -webkit-mask: url('/icons/tram-right-fill-color.svg') center / contain no-repeat;"></span>
									{$_('headingLocalRail')}
								</button>
							{:else if mode === 'bus'}
								<button
									class={`px-4 py-2 text-sm font-medium border-b-2 transition-colors flex items-center gap-2 ${active_tab === 'bus' ? 'border-blue-500 text-blue-600 dark:text-blue-400' : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300'}`}
									on:click={() => (active_tab = 'bus')}
								>
									<span aria-hidden="true" class="w-5 h-5 shrink-0 bg-current" style="mask: url('/icons/bus-right-fill-color.svg') center / contain no-repeat; -webkit-mask: url('/icons/bus-right-fill-color.svg') center / contain no-repeat;"></span>
									{$_('headingBus')}
								</button>
							{:else if mode === 'coach'}
								<button
									class={`px-4 py-2 text-sm font-medium border-b-2 transition-colors flex items-center gap-2 ${active_tab === 'coach' ? 'border-blue-500 text-blue-600 dark:text-blue-400' : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300'}`}
									on:click={() => (active_tab = 'coach')}
								>
									<span aria-hidden="true" class="w-5 h-5 shrink-0 bg-current" style="mask: url('/icons/bus-right-fill-color.svg') center / contain no-repeat; -webkit-mask: url('/icons/bus-right-fill-color.svg') center / contain no-repeat;"></span>
									{$_('headingCoach')}
								</button>
							{:else if mode === 'other'}
								<button
									class={`px-4 py-2 text-sm font-medium border-b-2 transition-colors flex items-center gap-2 ${active_tab === 'other' ? 'border-blue-500 text-blue-600 dark:text-blue-400' : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300'}`}
									on:click={() => (active_tab = 'other')}
								>
									<svg aria-hidden="true" class="w-5 h-5 shrink-0" viewBox="0 0 24 24" fill="currentColor"><circle cx="6" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="18" cy="12" r="1.5"/></svg>
									{$_('headingOther')}
								</button>
							{/if}
						{/each}
					</div>
				{/if}

				{#if route_filters_enabled}
					<DepartureRouteFilterRow
						filters={route_filters}
						selected={selected_routes}
						onToggle={toggle_route}
						onReset={() => (selected_routes = new Set())}
					/>
				{/if}

				{#if active_tab === 'rail' && regionId && train_categories[regionId]}
					<div class="flex flex-row flex-wrap gap-2 ml-1 mb-3 mt-2 items-center">
						{#each train_categories[regionId] as cat}
							{@const active = enabled_categories.has(cat)}
							<button
								class={`px-3 py-1 text-xs font-semibold rounded-full border transition-all cursor-pointer ${
									active
										? 'bg-blue-500 border-blue-500 text-white hover:bg-blue-600'
										: 'bg-transparent border-gray-300 text-gray-500 hover:text-gray-700 hover:border-gray-400 dark:border-gray-600 dark:text-gray-400 dark:hover:text-gray-300'
								}`}
								on:click={() => toggle_category(cat)}
							>
								{cat}
							</button>
						{/each}
					</div>
				{/if}
			</div>

			<div
				bind:this={scrollContainer}
				class="catenary-scroll overflow-y-auto pb-64 pr-2 flex-1"
				on:scroll={onScroll}
			>
				<div class="flex flex-col">
					<div>
						<button
							class="mt-1 ml-1 mb-1 px-3 py-1.5 font-semibold border border-gray-400 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-[1px] inline-flex items-center w-auto cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
							on:click={loadEarlier}
							disabled={earlier_loading || pages.some((p) => p.loading) || !hasLoadedDepartures}
							aria-busy={earlier_loading}
						>
							<span class="inline-block align-bottom mr-1">
								{#if earlier_loading}
									<svg class="animate-spin h-4 w-4 text-gray-900 dark:text-gray-100" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
										<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
										<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
									</svg>
								{:else}
									<span class="material-symbols-outlined"> keyboard_arrow_up </span>
								{/if}
							</span>
							<span>{$_('earlier')}</span>
						</button>
					</div>

					{#if Object.keys(filtered_dates_to_events).length > 0}
						{#each Object.keys(filtered_dates_to_events) as date_code (date_code)}
							<p class="text-md font-semibold mt-0 mb-1 mx-3">
								{new Date(date_code).toLocaleDateString(
									timezone_to_locale(locale_inside_component, displayTimezone),
									{
										year: 'numeric',
										month: 'numeric',
										day: 'numeric',
										weekday: 'long',
										timeZone: 'UTC'
									}
								)}
							</p>

							<!-- Correct Logic Implementation -->
							{#if active_tab === 'rail' || active_tab === 'rer' || active_tab === 'transilien'}
								<table class="w-full border-collapse">
									<tbody>
										{#each filtered_dates_to_events[date_code] as event (composeEventKey(event))}
											{@const eventAlerts = (alertsByEventKey[composeEventKey(event)] ?? []).filter((alert) =>
												isDepartureAlertVisible(alert, current_time / 1000)
											)}
											<StationScreenTrainRow
												eurostyle={is_inside_eurostyle}
												swiss_style={is_inside_switzerland}
												{event}
												data_from_server={data_meta}
												{current_time}
												{show_seconds}
												use_symbol_sign={true}
												timezone={displayTimezone}
												{eventAlerts}
											/>
										{/each}
									</tbody>
								</table>
							{:else}
								<!-- Non-Rail (Div) List -->
								{#each filtered_dates_to_events[date_code] as event (composeEventKey(event))}
									{@const shortName =
										data_meta.routes?.[event.chateau]?.[event.route_id]?.short_name}
									{@const longName = data_meta.routes?.[event.chateau]?.[event.route_id]?.long_name}
									{@const routeColor = data_meta.routes?.[event.chateau]?.[event.route_id]?.color}
									{@const textColor =
										data_meta.routes?.[event.chateau]?.[event.route_id]?.text_color}
									{@const isSubway =
										event.chateau === MTA_CHATEAU_ID && isSubwayRouteId(event.route_id)}
									{@const isRatp = event.chateau === IDFM_CHATEAU_ID && isRatpRoute(shortName)}
									{@const eventAlerts = (alertsByEventKey[composeEventKey(event)] ?? []).filter((alert) =>
										isDepartureAlertVisible(alert, current_time / 1000)
									)}
									<div
										data-departure-row
										class="mx-1 py-1 border-b-1 border-gray-500 hover:bg-gray-50 dark:hover:bg-gray-800"
										on:click={() => {
											data_stack_store.update((x) => {
												x.push(
													new StackInterface(
														new SingleTrip(
															event.chateau,
															event.trip_id,
															event.route_id,
															null,
															event.service_date.replace(/-/g, ''),
															null,
															null
														)
													)
												);
												return x;
											});
										}}
									>
										<div
											class={`${(event.realtime_departure || event.scheduled_departure) < current_time / 1000 && event.scheduled_departure < current_time / 1000 ? 'opacity-80' : ''} ${event.trip_cancelled ? 'opacity-60' : ''}`}
										>
										
										<StopScreenRow
											{event}
											timezone={displayTimezone}
											{current_time}
											{show_seconds}
											use_symbol_sign={true}
											show_arrivals={event.last_stop}
										/>
											<p>
												{#if isSubway && shortName}
													<MtaBullet route_short_name={shortName} matchTextHeight={true} />
												{:else if isRatp && shortName}
													<RatpBullet route_short_name={shortName} matchTextHeight={true} />
												{:else if shortName}
													<span
														class="rounded-xs font-bold px-0.5 mx-1 py-0.5"
														style={`background: ${routeColor}; color: ${textColor};`}
													>
														{shortName}
													</span>
												{:else if longName}
													<span
														class="rounded-xs font-semibold px-0.5 mx-1 py-0.5"
														style={`background: ${routeColor}; color: ${textColor};`}
													>
														{longName}
													</span>
												{/if}
												{#if event.trip_short_name}
													<span class="font-bold">{event.trip_short_name}</span>
												{/if}
												{event.headsign}
												{#if eventAlerts.length > 0}
													<span class="inline-block align-middle ml-1">
														<img src="/icons/service_alert.svg" alt="" class="w-3.5 h-3.5" />
													</span>
												{/if}
											</p>

											{#if event.last_stop}
												<p>
													<span class="ml-1 text-xs font-bold align-middle">
														{$_('last_stop')}</span
													>
												</p>
											{/if}
										</div>


										{#if show_gtfs_ids}
											<p class="font-mono">trip id: {event.trip_id}</p>
										{/if}

										{#if event.platform_string_realtime}
											<p>{$_('platform')} {event.platform_string_realtime}</p>
										{/if}
										{#if event.vehicle_number}
											<p class="text-sm opacity-80">{$_('vehicle')}: {event.vehicle_number}</p>
										{/if}
									</div>
								{/each}
							{/if}
						{/each}

					{:else if !hasLoadedDepartures}
						{#if initialLoadError}
							<p class="ml-2" role="alert">Unable to load departures.</p>
							<button class="ml-2 underline" on:click={loadInitialPages}>Try again</button>
						{:else}
							<p class="ml-2">Loading…</p>
						{/if}
					{:else}
						<p class="ml-2">No departures.</p>
					{/if}

					<!-- Keep the board and its pager mounted during refreshes, including empty pages. -->
					{#if hasLoadedDepartures}
						<div class="w-full text-center py-4 text-sm opacity-80">
							{#if pages.some((p) => p.loading)}
								<span>{$_('loadingmoredepartures')}…</span>
							{/if}
							<button class="underline" on:click={loadNextPage}>{$_('loadmore')}</button>
						</div>
					{/if}
				</div>
			</div>
		{/if}
	{:else}
		<p class="ml-2">Loading …</p>
	{/if}
</div>
