<script lang="ts">
	import * as maplibregl from 'maplibre-gl';
	import 'maplibre-gl/dist/maplibre-gl.css';
	import { onMount } from 'svelte';
	import { configureMapLibreWorkers } from '$lib/features/map/configureMapLibreWorkers';
	import { shapeRouteHitsAtPoint, type ShapeRouteHit } from '$lib/features/map/layers/railSegments';

	let container: HTMLDivElement;
	let zoom = 8;
	let selected: ShapeRouteHit[] = [];
	let error = '';
	let loading = true;
	let featureCount = 0;
	let modeCounts = { rail: 0, metro: 0, tram: 0 };
	const segmentLayers = ['railsegments-only', 'metrosegments-only', 'tramsegments-only'];
	let tileStatus = 'Checking tile endpoint…';

	onMount(() => {
		configureMapLibreWorkers();
		const map = new maplibregl.Map({
			container,
			hash: 'pos',
			center: [-0.1276, 51.5072],
			zoom: 8,
			minZoom: 0,
			maxZoom: 22,
			style: '/light-style.json',
			showTileBoundaries: true
		});
		map.addControl(new maplibregl.NavigationControl(), 'top-right');
		map.on('load', () => {
			map.addSource('railsegments', {
				type: 'vector',
				tiles: ['https://birch.catenarymaps.org/rail_shape_segments/{z}/{x}/{y}?scope=map&mode=all'],
				minzoom: 0,
				maxzoom: 22,
				attribution: 'Catenary Maps'
			});
			// All three layers share the same all-mode segment tiles. Draw local
			// transit above mainline rail so shared corridors remain inspectable.
			for (const [id, types] of [
				['railsegments-only', [2]],
				['metrosegments-only', [1, 7, 12]],
				['tramsegments-only', [0, 5]]
			] as const) {
				map.addLayer({
					id,
					type: 'line',
					source: 'railsegments',
					'source-layer': 'data',
					filter: ['in', ['to-number', ['get', 'route_type']], ['literal', [...types]]],
					layout: { 'line-cap': 'round', 'line-join': 'round' },
					paint: {
						'line-color': ['to-color', ['concat', '#', ['to-string', ['coalesce', ['get', 'color'], '515152']]], '#515152'],
						'line-width': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1.2, 9, 2, 12, 3, 18, 5],
						'line-opacity': 1
					}
				});
			}
			map.on('idle', () => {
				loading = false;
				modeCounts = {
					rail: map.queryRenderedFeatures({ layers: [segmentLayers[0]] }).length,
					metro: map.queryRenderedFeatures({ layers: [segmentLayers[1]] }).length,
					tram: map.queryRenderedFeatures({ layers: [segmentLayers[2]] }).length
				};
				featureCount = modeCounts.rail + modeCounts.metro + modeCounts.tram;
			});
			let clickGeneration = 0;
			map.on('click', async (event) => {
				const generation = ++clickGeneration;
				const { x, y } = event.point;
				const hits = await shapeRouteHitsAtPoint(map.queryRenderedFeatures(
					[[x - 5, y - 5], [x + 5, y + 5]], { layers: segmentLayers }
				), event.lngLat.lat, event.lngLat.lng, map.getZoom());
				if (generation === clickGeneration) selected = hits;
			});
			map.on('mousemove', (event) => {
				map.getCanvas().style.cursor = map.queryRenderedFeatures(event.point, { layers: segmentLayers }).length ? 'pointer' : '';
			});
		});
		map.on('zoom', () => { zoom = map.getZoom(); });
		map.on('error', (event) => { error = event.error?.message ?? 'Failed to load rail segment tiles'; loading = false; });
		zoom = map.getZoom();
		const controller = new AbortController();
		// Probe a tile at the actual starting camera, not an arbitrary city.
		const center = map.getCenter();
		const z = Math.floor(map.getZoom());
		const n = 2 ** z;
		const x = ((Math.floor((center.lng + 180) / 360 * n) % n) + n) % n;
		const lat = Math.max(-85.051129, Math.min(85.051129, center.lat)) * Math.PI / 180;
		const y = Math.max(0, Math.min(n - 1, Math.floor((1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2 * n)));
		fetch(`https://birch.catenarymaps.org/rail_shape_segments/${z}/${x}/${y}?scope=map&mode=all`, { signal: controller.signal })
			.then(async (response) => {
				if (!response.ok) throw new Error(`Tile endpoint HTTP ${response.status}`);
				const type = response.headers.get('content-type') ?? '';
				if (!/protobuf|vector-tile|octet-stream/i.test(type)) throw new Error(`Unexpected tile content type: ${type}`);
				const bytes = (await response.arrayBuffer()).byteLength;
				tileStatus = bytes ? `Initial tile: ${bytes.toLocaleString()} bytes` : 'Initial tile is empty; check Maple ingestion or pan to another region.';
			})
			.catch((err) => { if (!controller.signal.aborted) tileStatus = String(err); });
		return () => { controller.abort(); map.remove(); };
	});
</script>

<svelte:head>
	<title>Catenary Maps – Rail segments only</title>
</svelte:head>

<div bind:this={container} class="rail-demo-map" aria-label="Rail segment demonstration map"></div>
<aside class="fixed top-3 left-3 z-10 max-w-[min(24rem,80vw)] max-h-[70vh] overflow-auto rounded-lg bg-white p-3 text-sm text-gray-900 shadow">
	<h1 class="font-semibold">Rail segments only</h1>
	<p>Zoom {zoom.toFixed(2)} · All rail modes</p>
	<p class="text-xs text-gray-600">Consolidated geometry at every zoom over the light basemap. No original GTFS shapes.</p>
	{#if loading}<p role="status">Loading segment tiles…</p>{/if}
	<p class="text-xs">{tileStatus}</p>
	<p class="text-xs">Rendered features: {featureCount}</p>
	<p class="text-xs">Rail: {modeCounts.rail} · Metro: {modeCounts.metro} · Tram: {modeCounts.tram}</p>
	{#if !loading && featureCount === 0 && !error}<p class="text-amber-700">No rail segments in view. Existing GTFS feeds must be re-ingested by Maple before segments become available.</p>{/if}
	{#if error}<p role="alert" class="text-red-700">{error}</p>{/if}
	{#if selected.length}
		<h2 class="mt-2 font-semibold">Selected routes</h2>
		{#each selected as route (JSON.stringify([route.chateau, route.routeId]))}
			<div class="mt-1 flex items-start gap-2">
				<span class="mt-1 inline-block h-3 w-3 shrink-0 rounded-full" style:background-color={route.color}></span>
				<div>
					<p>{route.name}</p>
					<p class="break-all text-xs text-gray-600">{route.chateau} / {route.routeId}</p>
				</div>
			</div>
		{/each}
	{:else}
		<p class="mt-2 text-xs">Click a segment to inspect its route memberships.</p>
	{/if}
</aside>

<style>
	/* MapLibre's stylesheet sets .maplibregl-map to position: relative.
	   Use a scoped rule with higher specificity and explicit viewport size. */
	.rail-demo-map {
		position: fixed;
		top: 0;
		left: 0;
		width: 100vw;
		height: 100vh;
		height: 100dvh;
	}
</style>
