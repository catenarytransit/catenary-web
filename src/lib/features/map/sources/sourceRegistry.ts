import type maplibregl from 'maplibre-gl';

const VECTOR_SOURCES = [
	{ id: 'railsegments', url: 'https://birch.catenarymaps.org/rail_shape_segments' },
	{ id: 'railunprocessed', url: 'https://birch.catenarymaps.org/rail_shapes_unprocessed' },
	{ id: 'intercityrailshapes', url: 'https://birch1.catenarymaps.org/shapes_intercity_rail' },
	{ id: 'localcityrailshapes', url: 'https://birch2.catenarymaps.org/shapes_local_rail' },
	{ id: 'othershapes', url: 'https://birch3.catenarymaps.org/shapes_ferry' },
	{ id: 'busshapes', url: 'https://birch4.catenarymaps.org/shapes_bus' },
	{ id: 'busstops', url: 'https://birch6.catenarymaps.org/busstops' },
	{ id: 'coachshapes', url: 'https://birch4.catenarymaps.org/shapes_coach' },
	{ id: 'coachstops', url: 'https://birch6.catenarymaps.org/coachstops' },
	{ id: 'stationfeatures', url: 'https://birch7.catenarymaps.org/station_features' },
	{ id: 'railstops', url: 'https://birch5.catenarymaps.org/unmatched_railstops' },
	{ id: 'otherstops', url: 'https://birch8.catenarymaps.org/otherstops' },
	{ id: 'osmstations', url: 'https://birch.catenarymaps.org/osm_stations' },
	{ id: 'osmstationsranked', url: 'https://birch.catenarymaps.org/osm_stations_ranked' }
] as const;

const REALTIME_SOURCES = ['buses', 'coach', 'localrail', 'intercityrail', 'other'] as const;
const TRAJECTORY_SOURCES = [
	'trajectory_buses',
	'trajectory_localrail',
	'trajectory_intercityrail',
	'trajectory_other'
] as const;

type GeoJsonData = maplibregl.GeoJSONSourceSpecification['data'];

const emptyFeatureCollection: GeoJsonData = {
	type: 'FeatureCollection',
	features: []
};

function addGeoJsonSource(
	map: maplibregl.Map,
	id: string,
	data: GeoJsonData
): void {
	if (!map.getSource(id)) {
		map.addSource(id, { type: 'geojson', data });
	}
}

export function addApplicationSources(
	map: maplibregl.Map,
	chateauData: GeoJsonData | null
): void {
	addGeoJsonSource(map, 'cypress_results', emptyFeatureCollection);
	addGeoJsonSource(map, 'chateaus', chateauData ?? emptyFeatureCollection);

	for (const { id, url } of VECTOR_SOURCES) {
		if (!map.getSource(id)) {
			map.addSource(id, { type: 'vector', url });
		}
	}

	for (const id of [...REALTIME_SOURCES, ...TRAJECTORY_SOURCES]) {
		addGeoJsonSource(map, id, emptyFeatureCollection);
	}

	if (!map.getLayer('cypress_results_symbol')) {
		map.addLayer({
			id: 'cypress_results_symbol',
			type: 'symbol',
			source: 'cypress_results',
			layout: {
				'icon-image': 'station-enter',
				'icon-size': 0.3,
				'icon-allow-overlap': true,
				'icon-ignore-placement': true
			},
			paint: { 'icon-opacity': 0.9 }
		});
	}

	if (!map.getLayer('chateaus_calc')) {
		map.addLayer({
			id: 'chateaus_calc',
			type: 'fill',
			source: 'chateaus',
			paint: {
				'fill-color': '#ffffff',
				'fill-opacity': 0
			}
		});
	}
}
