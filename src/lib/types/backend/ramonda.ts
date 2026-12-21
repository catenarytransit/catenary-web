import type {
	AspenStopTimeEvent,
	AspenisedAlert,
	AspenisedVehicleDescriptor,
	IsoDateString,
	PostgresRoute,
	UnixSeconds
} from './common';
import { isRecord } from './common';


export interface QueryTripInformationParams {
	trip_id: string;
	start_time?: string | null;
	start_date?: string | null;
	route_id?: string | null;
}

export interface StopTimeRefresh {
	stop_id: string | null;
	rt_arrival: AspenStopTimeEvent | null;
	rt_departure: AspenStopTimeEvent | null;
	schedule_relationship: number | null;
	gtfs_stop_sequence: number | null;
	rt_platform_string: string | null;
	departure_occupancy_status: number | null;
	platform_info: unknown | null;
}

export interface GtfsRtRefreshData {
	stoptimes: StopTimeRefresh[];
	timestamp: UnixSeconds | null;
	trip_id: string | null;
	chateau: string | null;
}

export interface StopTimeIntroduction {
	stop_id: string;
	name: string | null;
	translations: Record<string, string> | null;
	platform_code: string | null;
	rt_platform_string: string | null;
	timezone: string | null;
	code: string | null;
	longitude: number | null;
	latitude: number | null;
	scheduled_arrival_time_unix_seconds: UnixSeconds | null;
	scheduled_departure_time_unix_seconds: UnixSeconds | null;
	rt_arrival: AspenStopTimeEvent | null;
	rt_departure: AspenStopTimeEvent | null;
	schedule_relationship: number | null;
	gtfs_stop_sequence: number | null;
	interpolated_stoptime_unix_seconds: UnixSeconds | null;
	timepoint: boolean | null;
	replaced_stop: boolean;
	osm_station_id: number | null;
	platform_info: unknown | null;
}

export interface TripIntroductionInformation {
	stoptimes: StopTimeIntroduction[];
	tz: string;
	block_id: string | null;
	bikes_allowed: number;
	wheelchair_accessible: number;
	has_frequencies: boolean;
	route_id: string;
	agency_id: string;
	agency_name: string;
	trip_headsign: string | null;
	route_short_name: string | null;
	trip_short_name: string | null;
	route_long_name: string | null;
	color: string | null;
	text_color: string | null;
	vehicle: AspenisedVehicleDescriptor | null;
	route_type: number;
	stop_id_to_alert_ids: Record<string, string[]>;
	alert_id_to_alert: Record<string, AspenisedAlert>;
	alert_ids_for_this_route: string[];
	alert_ids_for_this_trip: string[];
	shape_polyline: string | null;
	trip_id_found_in_db: boolean;
	service_date: IsoDateString | null;
	schedule_trip_exists: boolean;
	rt_shape: boolean;
	old_shape_polyline: string | null;
	cancelled_stoptimes: StopTimeIntroduction[];
	is_cancelled: boolean;
	deleted: boolean;
	connecting_routes: Record<string, Record<string, PostgresRoute>> | null;
	connections_per_stop: Record<string, Record<string, string[]>> | null;
	trip_id: string | null;
	chateau: string | null;
	consist: unknown | null;
	sbb_formation: unknown | null;
}

export type TripIdentity = QueryTripInformationParams & { chateau: string };
export interface VehicleIdentity {
    vehicle_id: string | null;
    gtfs_rt_id: string | null;
}
export interface VehiclePosition {
    trip: (QueryTripInformationParams & { trip_headsign?: string | null; delay?: number | null }) | null;
    vehicle: AspenisedVehicleDescriptor | null;
    position: { latitude: number; longitude: number; speed: number | null; bearing: number | null } | null;
    route_type: number;
    timestamp: number | null;
    occupancy_status: number | null;
    occupancy_percentage: number | null;
}
export interface TrackedVehicle {
    entity_id: string;
    position: VehiclePosition;
}
export type VehicleTrackingQuery =
    | { Trip: { params: QueryTripInformationParams; vehicle_id: string | null } }
    | { Vehicle: VehicleIdentity };
export interface VehicleFrame {
    type: 'initial_vehicle' | 'update_vehicle' | 'vehicle_trip_changed';
    chateau: string;
    query: VehicleTrackingQuery;
    vehicles: TrackedVehicle[];
}

export type RamondaClientMessage =
	| ({ type: 'subscribe_trip'; chateau: string; include_vehicle_positions?: boolean; vehicle_id?: string | null } & QueryTripInformationParams)
	| ({ type: 'unsubscribe_trip'; chateau: string } & QueryTripInformationParams)
	| ({ type: 'subscribe_vehicle' | 'unsubscribe_vehicle'; chateau: string } & VehicleIdentity)
	| { type: 'unsubscribe_all_trips' }
	| { type: 'ping' };

export type RamondaServerMessage =
	| { type: 'initial_trip'; subscription: TripIdentity; data: TripIntroductionInformation }
	| { type: 'update_trip'; subscription: TripIdentity; data: GtfsRtRefreshData }
	| { type: 'error'; message: string; subscription?: TripIdentity }
	| VehicleFrame
	| { type: 'pong' };

export function isRamondaServerMessage(value: unknown): value is RamondaServerMessage {
	if (!isRecord(value) || typeof value.type !== 'string') return false;

	switch (value.type) {
		case 'initial_trip':
			return isRecord(value.subscription) && isRecord(value.data) && Array.isArray(value.data.stoptimes);
		case 'update_trip':
			return isRecord(value.subscription) && isRecord(value.data) && Array.isArray(value.data.stoptimes);
        case 'initial_vehicle':
        case 'update_vehicle':
        case 'vehicle_trip_changed':
            return typeof value.chateau === 'string' && isRecord(value.query) &&
                (isRecord(value.query.Trip) && isRecord(value.query.Trip.params) || isRecord(value.query.Vehicle)) &&
                Array.isArray(value.vehicles) && value.vehicles.every(v => isRecord(v) &&
                    typeof v.entity_id === 'string' && isRecord(v.position));
		case 'error':
			return typeof value.message === 'string';
		case 'pong':
			return true;
		default:
			return false;
	}
}
