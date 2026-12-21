import type { EvacuationDetails } from '$lib/features/map/layers/evacuationDetails';
import type { JourneyTripSegment } from '$lib/features/directions/journeyTripInfo';
import { writable } from 'svelte/store';

export class StackInterface {
	public data:
		| SingleTrip
		| VehicleSelectedStack
		| RouteStack
		| StopStack
		| NearbyDeparturesStack
		| MapSelectionScreen
		| SettingsStack
		| TripPlannerStack
		| BlockStack
		| VehicleHistoryStack
		| OsmItemStack
		| OsmStationStack
		| WeatherAlertStack
		| EvacuationStack;

	constructor(
		data:
			| SingleTrip
			| VehicleSelectedStack
			| RouteStack
			| StopStack
			| NearbyDeparturesStack
			| MapSelectionScreen
			| SettingsStack
		| TripPlannerStack
			| BlockStack
			| VehicleHistoryStack
			| OsmItemStack
			| OsmStationStack
			| WeatherAlertStack
			| EvacuationStack,
		// Preserve the camera for selections made directly on the map or its chooser.
		public openedFromMap = false
	) {
		this.data = data;
	}
}

export class MapSelectionScreen {
	public arrayofoptions: MapSelectionOption[];
	// Deferred route memberships belong to this selection, not the current sidebar.
	public routeLookup = writable<{ options: MapSelectionOption[]; loading: boolean }>({
		options: [],
		loading: false
	});

	constructor(arrayofoptions: MapSelectionOption[]) {
		this.arrayofoptions = arrayofoptions;
	}
}

export class MapSelectionOption {
	public data: StopMapSelector | RouteMapSelector | VehicleMapSelector | OsmStationMapSelector;

	constructor(
		data: StopMapSelector | RouteMapSelector | VehicleMapSelector | OsmStationMapSelector
	) {
		this.data = data;
	}
}

export class OsmItemStack {
	public osm_id: string;
	public osm_class: string;
	public osm_type: string | null;

	constructor(osm_id: string, osm_class: string, osm_type: string | null) {
		this.osm_id = osm_id;
		this.osm_class = osm_class;
		this.osm_type = osm_type;
	}
}

export class OsmSearchResultStack extends OsmItemStack {
	public name: string;
	public address: string;
	public lat: number;
	public lon: number;

	constructor(
		osm_id: string,
		osm_class: string,
		osm_type: string | null,
		name: string,
		address: string,
		lat: number,
		lon: number
	) {
		super(osm_id, osm_class, osm_type);
		this.name = name;
		this.address = address;
		this.lat = lat;
		this.lon = lon;
	}
}

export class BlockStack {
	public chateau_id: string;
	public block_id: string;
	public service_date: string;

	constructor(chateau_id: string, block_id: string, service_date: string) {
		this.chateau_id = chateau_id;
		this.block_id = block_id;
		this.service_date = service_date;
	}
}

export class VehicleHistoryStack {
	public chateau_id: string | null;
	public vehicle_id: string;
	public route_id: string | null;
	public unified_agency_id: string | null;

	constructor(
		chateau_id: string | null,
		vehicle_id: string,
		route_id: string | null,
		unified_agency_id: string | null = null
	) {
		this.chateau_id = chateau_id;
		this.vehicle_id = vehicle_id;
		this.route_id = route_id;
		this.unified_agency_id = unified_agency_id;
	}
}

export class StopMapSelector {
	public chateau_id: string;
	public stop_id: string;
	public stop_name: string;

	constructor(chateau_id: string, stop_id: string, stop_name: string) {
		this.chateau_id = chateau_id;
		this.stop_id = stop_id;
		this.stop_name = stop_name;
	}
}

export class VehicleMapSelector {
	public chateau_id: string;
	public vehicle_id: string;
	public route_id: string | null;
	public headsign: string;
	public triplabel: string;
	public colour: string;
	public route_short_name: string | null;
	public route_long_name: string | null;
	public route_type: number;
	public trip_short_name: string | null;
	public text_colour: string;
	public gtfs_id: string;
	public trip_id: string | null;
	public start_time: string | null;
	public start_date: string | null;

	constructor(
		chateau_id: string,
		vehicle_id: string,
		route_id: string | null,
		headsign: string,
		triplabel: string,
		colour: string,
		route_short_name: string | null,
		route_long_name: string | null,
		route_type: number,
		trip_short_name: string | null,
		text_colour: string,
		gtfs_id: string,
		trip_id: string | null,
		start_time: string | null,
		start_date: string | null
	) {
		this.chateau_id = chateau_id;
		this.vehicle_id = vehicle_id;
		this.route_id = route_id;
		this.headsign = headsign;
		this.triplabel = triplabel;
		this.colour = colour;
		this.route_short_name = route_short_name;
		this.route_long_name = route_long_name;
		this.route_type = route_type;
		this.trip_short_name = trip_short_name;
		this.text_colour = text_colour;
		this.gtfs_id = gtfs_id;
		this.trip_id = trip_id;
		this.start_time = start_time;
		this.start_date = start_date;
	}
}

export class RouteMapSelector {
	public chateau_id: string;
	public route_id: string;
	public colour: string;
	public name: string | null;

	constructor(chateau_id: string, route_id: string, colour: string, name: string, public text_colour: string = '#ffffff') {
		this.chateau_id = chateau_id;
		this.route_id = route_id;
		this.colour = colour;
		this.name = name;
	}
}

export class SingleTrip {
	public chateau_id: string;
	public trip_id: string | null;
	public route_id: string | null;
	public start_time: string | null;
	public start_date: string | null;
	public vehicle_id: string | null;
	public route_type: number | null;

	constructor(
		chateau_id: string,
		trip_id: string | null,
		route_id: string | null,
		start_time: string | null,
		start_date: string | null,
		vehicle_id: string | null,
		route_type: number | null,
		public journeySegment: JourneyTripSegment | null = null
	) {
		this.chateau_id = chateau_id;
		this.trip_id = trip_id;
		this.route_id = route_id;
		this.start_time = start_time;
		this.start_date = start_date;
		this.vehicle_id = vehicle_id;
		this.route_type = route_type;
	}
}

export class RouteStack {
	public chateau_id: string;
	public route_id: string;

	constructor(chateau_id: string, route_id: string) {
		this.chateau_id = chateau_id;
		this.route_id = route_id;
	}
}

export class StopStack {
	public chateau_id: string;
	public stop_id: string;
	public is_now?: boolean;
	public selected_unix_time?: number;

	constructor(chateau_id: string, stop_id: string, is_now?: boolean, selected_unix_time?: number) {
		this.chateau_id = chateau_id;
		this.stop_id = stop_id;
		this.is_now = is_now;
		this.selected_unix_time = selected_unix_time;
	}
}

export class NearbyDeparturesStack {
	public chateau_id: string;
	public lat: number;
	public lon: number;
	public is_now?: boolean;
	public selected_unix_time?: number;

	constructor(chateau_id: string, lat: number, lon: number, is_now?: boolean, selected_unix_time?: number) {
		this.chateau_id = chateau_id;
		this.lat = lat;
		this.lon = lon;
		this.is_now = is_now;
		this.selected_unix_time = selected_unix_time;
	}
}

export class VehicleSelectedStack {
	public chateau_id: string;
	public vehicle_id: string | null;
	public gtfs_id: string;

	constructor(chateau_id: string, vehicle_id: string | null, gtfs_id: string) {
		this.chateau_id = chateau_id;
		this.vehicle_id = vehicle_id;
		this.gtfs_id = gtfs_id;
	}
}

export class TripPlannerStack {
	constructor(
		public fromLat: number | null = null,
		public fromLon: number | null = null,
		public fromName: string | null = null,
		public toLat: number | null = null,
		public toLon: number | null = null,
		public toName: string | null = null,
		public departure: number | null = null,
		public timeMode: 'depart' | 'arrive' = 'depart'
	) {}
}

export class SettingsStack {
	constructor() {}
}

export class OsmStationStack {
	public osm_id: string;
	public name: string | null;
	public mode_type: string | null;
	public lat: number | null;
	public lon: number | null;
	public is_now?: boolean;
	public selected_unix_time?: number;

	constructor(
		osm_id: string,
		name: string | null,
		mode_type: string | null,
		lat: number | null = null,
		lon: number | null = null,
		is_now?: boolean,
		selected_unix_time?: number
	) {
		this.osm_id = osm_id;
		this.name = name;
		this.mode_type = mode_type;
		this.lat = lat;
		this.lon = lon;
		this.is_now = is_now;
		this.selected_unix_time = selected_unix_time;
	}
}

export class OsmStationMapSelector {
	public osm_id: string;
	public name: string | null;
	public mode_type: string | null;
	public lat: number | null;
	public lon: number | null;

	constructor(
		osm_id: string,
		name: string | null,
		mode_type: string | null,
		lat: number | null = null,
		lon: number | null = null
	) {
		this.osm_id = osm_id;
		this.name = name;
		this.mode_type = mode_type;
		this.lat = lat;
		this.lon = lon;
	}
}

type PageQueryValue = string | number | boolean | null | undefined;

const PAGE_QUERY_KEYS = [
	'journey_segment',
	'page',
	'screen',
	'chateau',
	'unified_agency_id',
	'trip',
	'trip_id',
	'route',
	'route_id',
	'stop',
	'stop_id',
	'block',
	'block_id',
	'service_date',
	'osm_id',
	'osm_class',
	'osm_type',
	'name',
	'mode',
	'lat',
	'lon',
	'start_time',
	'start_date',
	'vehicle',
	'route_type',
	'from_lat', 'from_lon', 'from_name', 'to_lat', 'to_lon', 'to_name', 'departure', 'time_mode',
	'is_now',
	'time'
];

function replacePageQuery(params: Record<string, PageQueryValue>): void {
	if (typeof window === 'undefined') return;

	const url = new URL(window.location.href);
	for (const key of PAGE_QUERY_KEYS) {
		url.searchParams.delete(key);
	}

	for (const [key, value] of Object.entries(params)) {
		if (value !== null && value !== undefined && value !== '') {
			url.searchParams.set(key, String(value));
		}
	}

	const nextUrl = `${url.pathname}${url.search}${url.hash}`;
	const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
	if (nextUrl !== currentUrl) {
		window.history.replaceState(window.history.state, '', nextUrl);
	}
}

function stackDataToPageQuery(data: StackInterface['data']): Record<string, PageQueryValue> | null {
	if (data instanceof TripPlannerStack) return {
		page: 'directions', from_lat: data.fromLat, from_lon: data.fromLon,
		from_name: data.fromName, to_lat: data.toLat, to_lon: data.toLon,
		to_name: data.toName, departure: data.departure,
		time_mode: data.timeMode === 'arrive' ? 'arrive' : null
	};
	if (data instanceof SingleTrip) {
		return {
			page: 'trip',
			chateau: data.chateau_id,
			trip: data.trip_id,
			route: data.route_id,
			start_time: data.start_time,
			start_date: data.start_date,
			vehicle: data.vehicle_id,
			route_type: data.route_type,
			journey_segment: data.journeySegment ? JSON.stringify(data.journeySegment) : null
		};
	}

	if (data instanceof StopStack) {
		return {
			page: 'stop',
			chateau: data.chateau_id,
			stop: data.stop_id,
			is_now: data.is_now,
			time: data.is_now === false ? data.selected_unix_time : null
		};
	}

	if (data instanceof OsmStationStack) {
		return {
			page: 'osm_departures',
			osm_id: data.osm_id,
			name: data.name,
			mode: data.mode_type,
			lat: data.lat,
			lon: data.lon,
			is_now: data.is_now,
			time: data.is_now === false ? data.selected_unix_time : null
		};
	}

	if (data instanceof BlockStack) {
		return {
			page: 'block',
			chateau: data.chateau_id,
			block: data.block_id,
			service_date: data.service_date
		};
	}

	if (data instanceof VehicleHistoryStack) {
		return {
			page: 'vehicle_history',
			chateau: data.chateau_id,
			unified_agency_id: data.unified_agency_id,
			vehicle: data.vehicle_id,
			route: data.route_id
		};
	}

	if (data instanceof OsmItemStack) {
		return {
			page: 'osm_item',
			osm_id: data.osm_id,
			osm_class: data.osm_class,
			osm_type: data.osm_type
		};
	}

	if (data instanceof RouteStack) {
		return {
			page: 'route',
			chateau: data.chateau_id,
			route: data.route_id
		};
	}

	if (data instanceof NearbyDeparturesStack) {
		return {
			page: 'nearby',
			lat: data.lat,
			lon: data.lon
		};
	}

	return null;
}

export function syncStackUrl(stack: StackInterface[]): void {
	for (let index = stack.length - 1; index >= 0; index--) {
		const params = stackDataToPageQuery(stack[index].data);
		if (params) {
			replacePageQuery(params);
			return;
		}
	}

	replacePageQuery({});
}

export function syncNearbyDeparturesUrl(lat: number, lon: number): void {
	if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

	replacePageQuery({
		page: 'nearby',
		lat,
		lon
	});
}

export function clearNearbyDeparturesUrl(): void {
	if (typeof window === 'undefined') return;

	const page = new URL(window.location.href).searchParams.get('page');
	if (page === 'nearby' || page === 'nearby_departures') {
		replacePageQuery({});
	}
}

export class WeatherAlertStack {
	constructor(public url: string, public title: string) {}
}

export class EvacuationStack {
	constructor(public details: EvacuationDetails) {}
}
