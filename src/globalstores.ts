import {
	MapSelectionScreen,
	StackInterface,
	MapSelectionOption,
	SingleTrip,
	VehicleMapSelector,
	RouteStack,
	StopStack,
	RouteMapSelector,
	syncStackUrl
} from './components/stackenum';
import type {
	AspenisedVehiclePositionOutput,
	AspenisedVehicleRouteCache,
	PostgresRoute
} from '$lib/types/backend/common';
import type {
	BoundsInputPerLevel,
	RealtimeCategory,
	TileVehicleGrid
} from '$lib/types/backend/spruce';

export const consentGiven = writable<boolean | null>(null);

import { writable } from 'svelte/store';
import type { Writable } from 'svelte/store';

const data_stack_writable = writable<StackInterface[]>([]);

export const data_stack_store: Writable<StackInterface[]> = {
	subscribe: data_stack_writable.subscribe,
	set(value) {
		data_stack_writable.set(value);
		syncStackUrl(value);
	},
	update(updater) {
		data_stack_writable.update((value) => {
			const nextValue = updater(value);
			if (nextValue !== value || nextValue.length > 0) {
				// A no-op update of the initial empty stack must not erase an incoming deep link.
				syncStackUrl(nextValue);
			}
			return nextValue;
		});
	}
};
export const loadingRouteSignal = writable<AbortSignal | null>(null);
export const on_sidebar_trigger_store = writable(0);
export const clock_skew_store = writable<number | null>(null);

export const realtime_vehicle_locations_store: Writable<
	Record<RealtimeCategory, Record<string, Record<string, AspenisedVehiclePositionOutput>>>
> = writable({
	bus: {},
	coach: {},
	rail: {},
	metro: {},
	other: {}
});

// category -> chateau -> x tile -> y tile -> realtime id -> vehicle
export const realtime_vehicle_locations_storev2: Writable<
	Record<RealtimeCategory, Record<string, TileVehicleGrid>>
> = writable({
	bus: {},
	coach: {},
	rail: {},
	metro: {},
	other: {}
});

export type CategoryHash = Partial<Record<RealtimeCategory, number>>;

export type TileBounds = BoundsInputPerLevel;

export const current_orm_layer_type_store: Writable<string | null> = writable(null);
export const current_orm_layer_theme_is_dark_mode_store: Writable<boolean | null> = writable(null);

export const realtime_vehicle_route_cache_store: Writable<
	Record<string, Record<string, Record<string, AspenisedVehicleRouteCache>>>
> = writable({});
export const realtime_vehicle_route_cache_hash_store: Writable<Record<string, CategoryHash>> =
	writable({});

//chateau -> category -> tile bounds
export const previous_tile_boundaries_store: Writable<Record<string, Record<string, TileBounds>>> =
	writable({});

export const realtime_vehicle_locations_last_updated_store: Writable<Record<string, CategoryHash>> =
	writable({});
//chateau -> route_id -> route_data
export const route_cache: Writable<Record<string, Record<string, PostgresRoute>>> = writable({});
//chateau -> route_id_list
export const route_cache_agencies_known: Writable<Record<string, string[]>> = writable({});
export const lock_on_gps_store = writable(false);

export interface NearbySelectionFilterRouteType {
	bus: boolean;
	metro: boolean;
	rail: boolean;
	other: boolean;
}

export const nearby_departures_filter: Writable<NearbySelectionFilterRouteType> = writable({
	bus: false,
	metro: false,
	rail: false,
	other: false
});

//depreciated
export const dark_mode_store = writable(false);

// system, light, dark
export const ui_theme_store: Writable<string> = writable('system');

export const show_zombie_buses_store = writable(false);

export const usunits_store = writable(false);
export const show_my_location_store = writable(true);
export const show_location_circles_store = writable(true);
export const show_gtfs_ids_store = writable(false);
export const show_stop_codes_store = writable(false);

export const custom_icons_category_to_layer_id: Writable<Record<string, string[]>> = writable({});

export const map_pointer_store: Writable<maplibregl.Map | null> = writable(null);

export const geolocation_store: Writable<GeolocationPosition | null> = writable(null);

export const nearby_deps_cache_gps: Writable<any | null> = writable(null);

//0 for user location
//1 for user picks
export const nearby_pick_state_store: Writable<number> = writable(0);

export interface UserPicksNearby {
	longitude: number;
	latitude: number;
}

export const nearby_user_picks_store: Writable<UserPicksNearby | null> = writable(null);

export const chateaus_store: Writable<any | null> = writable(null);

export const show_seconds_store = writable(false);

export const show_topo_global_store = writable(false);

//chateau -> Vec<stop_id>
export const stops_to_hide_store: Writable<Record<string, string[]>> = writable({});

export const show_countdown_to_stop_store = writable(true);
export const show_osm_ids_store = writable(false);

