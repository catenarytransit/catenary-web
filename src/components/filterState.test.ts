import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Map } from 'maplibre-gl';
import { map_pointer_store, show_zombie_buses_store } from '../globalstores';
import { additional_filter_for_vehicles_store, applyVehicleFilters } from './filterState';
import { layerspercategory } from './layernames';

vi.mock('../globalstores', async () => {
	const { writable } = await import('svelte/store');
	return {
		map_pointer_store: writable(null),
		show_zombie_buses_store: writable(false)
	};
});

const setFilter = vi.fn();
const tripFilter = ['!=', ['coalesce', ['get', 'trip_id'], ''], ''];
const bearingFilters = [
	['!=', 0, ['get', 'bearing']],
	['==', true, ['get', 'has_bearing']]
];

beforeEach(() => {
	setFilter.mockClear();
	map_pointer_store.set({ getLayer: () => true, setFilter } as unknown as Map);
	show_zombie_buses_store.set(false);
	additional_filter_for_vehicles_store.set(null);
});

describe('vehicle direction indicator visibility', () => {
	it.each(['bus', 'coach', 'intercityrail', 'metro', 'tram', 'other'] as const)(
		'applies the same trip filter to all four %s vehicle layers and removes it when enabled',
		(category) => {
			const layers = layerspercategory[category];
			const routeFilters =
				category === 'tram'
					? [['any', ['==', ['get', 'route_type'], 0], ['==', ['get', 'route_type'], 5]]]
					: category === 'metro'
						? [['any', ['==', ['get', 'route_type'], 1], ['==', ['get', 'route_type'], 7], ['==', ['get', 'route_type'], 12]]]
						: [];

			for (const showTripless of [false, true, false]) {
				show_zombie_buses_store.set(showTripless);
				setFilter.mockClear();
				applyVehicleFilters(layers);

				const vehicleFilter = ['all', ...(showTripless ? [] : [tripFilter]), ...routeFilters];
				const pointerFilter = [...vehicleFilter, ...bearingFilters];
				expect(setFilter).toHaveBeenCalledWith(layers.livedots, vehicleFilter);
				expect(setFilter).toHaveBeenCalledWith(layers.labeldots, vehicleFilter);
				expect(setFilter).toHaveBeenCalledWith(layers.pointing, pointerFilter);
				expect(setFilter).toHaveBeenCalledWith(layers.pointingshell, pointerFilter);
			}
		}
	);

	it('keeps direction indicators restricted to the selected trip or route', () => {
		const additional = ['==', ['get', 'trip_id'], 'selected-trip'];
		additional_filter_for_vehicles_store.set(additional);
		const layers = layerspercategory.bus;
		applyVehicleFilters(layers);

		const vehicleFilter = ['all', tripFilter, additional];
		expect(setFilter).toHaveBeenCalledWith(layers.livedots, vehicleFilter);
		expect(setFilter).toHaveBeenCalledWith(layers.pointing, [...vehicleFilter, ...bearingFilters]);
		expect(setFilter).toHaveBeenCalledWith(layers.pointingshell, [...vehicleFilter, ...bearingFilters]);
	});
});
