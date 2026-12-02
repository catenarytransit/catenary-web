<script lang="ts">
	import * as maplibregl from 'maplibre-gl';
	import 'maplibre-gl/dist/maplibre-gl.css';
	import { onMount } from 'svelte';
	import { configureMapLibreWorkers } from '$lib/features/map/configureMapLibreWorkers';
	import { shapeRouteHits, type ShapeRouteHit } from '$lib/features/map/layers/railSegments';

	let container: HTMLDivElement;
	let zoom = 8;
	let selected: ShapeRouteHit[] = [];
	let error = '';
	let loading = true;

	onMount(() => {
		configureMapLibreWorkers();
		const map = new maplibregl.Map({
			container,
			hash: 'pos',
			center: [-0.1276, 51.5072],
			zoom: 8,
			minZoom: 0,
			maxZoom: 22,
			style: {
				version: 8,
				sources: {},
				layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#e8e8e8' } }]
			}
		});
		map.addControl(new maplibregl.NavigationControl(), 'top-right');
		map.on('load', () => {
			// Explicit tile template bypasses the production TileJSON maxzoom of
			// 11 so this diagnostic page requests actual segment tiles at high zoom.
			map.addSource('railsegments', {
				type: 'vector',
				tiles: ['https://birch.catenarymaps.org/rail_shape_segments/{z}/{x}/{y}?scope=map&mode=all'],
				minzoom: 0,
				maxzoom: 22,
				attribution: 'Catenary Maps'
			});
			map.addLayer({
				id: 'railsegments-only',
				type: 'line',
				source: 'railsegments',
				'source-layer': 'data',
				layout: { 'line-cap': 'round', 'line-join': 'round' },
				paint: {
					'line-color': ['to-color', ['concat', '#', ['coalesce', ['get', 'color'], '515152']], '#515152'],
					'line-width': ['interpolate', ['linear'], ['zoom'], 0, 0.5, 5, 0.8, 9, 1.5, 12, 2.5, 18, 4],
					'line-opacity': 1
				}
			});
			map.on('idle', () => { loading = false; });
			map.on('click', (event) => {
				const { x, y } = event.point;
				selected = shapeRouteHits(map.queryRenderedFeatures(
					[[x - 5, y - 5], [x + 5, y + 5]], { layers: ['railsegments-only'] }
				));
			});
			map.on('mouseenter', 'railsegments-only', () => { map.getCanvas().style.cursor = 'pointer'; });
			map.on('mouseleave', 'railsegments-only', () => { map.getCanvas().style.cursor = ''; });
		});
		map.on('zoom', () => { zoom = map.getZoom(); });
		map.on('error', (event) => { error = event.error?.message ?? 'Failed to load rail segment tiles'; loading = false; });
		zoom = map.getZoom();
		return () => map.remove();
	});
</script>

<svelte:head>
	<title>Catenary Maps – Rail segments only</title>
</svelte:head>

<div bind:this={container} class="fixed inset-0" aria-label="Rail segment demonstration map"></div>
<aside class="fixed top-3 left-3 z-10 max-w-[min(24rem,80vw)] max-h-[70vh] overflow-auto rounded-lg bg-white p-3 text-sm text-gray-900 shadow">
	<h1 class="font-semibold">Rail segments only</h1>
	<p>Zoom {zoom.toFixed(2)} · All rail modes</p>
	<p class="text-xs text-gray-600">Consolidated geometry at every zoom. No original shapes or basemap features.</p>
	{#if loading}<p role="status">Loading segment tiles…</p>{/if}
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
