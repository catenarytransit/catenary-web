<script lang="ts">
	import {
		BlockStack,
		WeatherAlertStack,
		EvacuationStack,
		TripPlannerStack,
		MapSelectionScreen,
		OsmItemStack,
		OsmSearchResultStack,
		OsmStationStack,
		RouteStack,
		SettingsStack,
		SingleTrip,
		StopStack,
		VehicleHistoryStack,
		VehicleSelectedStack,
		type StackInterface
	} from '$components/stackenum';
	import EvacuationPanel from './EvacuationPanel.svelte';
	import WeatherAlertPanel from './WeatherAlertPanel.svelte';
	import HomeButton from '$components/SidebarParts/home_button.svelte';
	import TripPlanner from '$components/TripPlanner.svelte';
	import SettingsMenu from '$components/SettingsMenu.svelte';
	import NearbyDepartures from '$components/NearbyDepartures.svelte';
	import SingleTripInfo from '$components/SingleTripInfo.svelte';
	import OsmItemInfo from '$components/OsmItemInfo.svelte';
	import OsmSearchResultInfo from '$components/OsmSearchResultInfo.svelte';
	import RouteScreen from '$components/RouteScreen.svelte';
	import VehicleInfo from '$components/vehicle_info.svelte';

	export let latest_item_on_stack: StackInterface | null;
	export let darkMode: boolean;
	export let usunits: boolean;
</script>

{#if !(latest_item_on_stack?.data instanceof TripPlannerStack)}
	<div class="md:mt-12"></div>
{/if}

{#if latest_item_on_stack != null}
	{#if latest_item_on_stack.data instanceof EvacuationStack}
		<HomeButton />
		<EvacuationPanel details={latest_item_on_stack.data.details} />
	{/if}
	{#if latest_item_on_stack.data instanceof WeatherAlertStack}
		<HomeButton />
		{#key latest_item_on_stack.data.url}
			<WeatherAlertPanel url={latest_item_on_stack.data.url} title={latest_item_on_stack.data.title} />
		{/key}
	{/if}
	{#if latest_item_on_stack.data instanceof MapSelectionScreen}
		{#await import('$components/MapSelectionScreen.svelte') then { default: MapSelectionScreenComponent }}
			<MapSelectionScreenComponent map_selection_screen={latest_item_on_stack.data} {darkMode} />
		{:catch error}
			<p class="p-4 text-red-500">Error loading component: {error.message}</p>
		{/await}
	{/if}

	{#if latest_item_on_stack.data instanceof TripPlannerStack}
		<TripPlanner />
	{/if}

	{#if latest_item_on_stack.data instanceof SettingsStack}
		<SettingsMenu />
	{/if}

	{#if latest_item_on_stack.data instanceof BlockStack}
		{#await import('$components/BlockScreen.svelte') then { default: BlockScreen }}
			<BlockScreen
				chateau={latest_item_on_stack.data.chateau_id}
				block_id={latest_item_on_stack.data.block_id}
				service_date={latest_item_on_stack.data.service_date}
			/>
		{:catch error}
			<p class="p-4 text-red-500">Error loading component: {error.message}</p>
		{/await}
	{/if}

	{#if latest_item_on_stack.data instanceof VehicleHistoryStack}
		{#await import('$components/VehicleHistoryScreen.svelte') then { default: VehicleHistoryScreen }}
			<VehicleHistoryScreen
				chateau={latest_item_on_stack.data.chateau_id}
				unified_agency_id={latest_item_on_stack.data.unified_agency_id}
				vehicle={latest_item_on_stack.data.vehicle_id}
				route_id={latest_item_on_stack.data.route_id}
			/>
		{:catch error}
			<p class="p-4 text-red-500">Error loading component: {error.message}</p>
		{/await}
	{/if}

	{#if latest_item_on_stack.data instanceof StopStack}
		{#await import('$components/StopScreen.svelte') then { default: StopScreen }}
			{#key JSON.stringify([latest_item_on_stack.data.chateau_id, latest_item_on_stack.data.stop_id])}
				<StopScreen
					preserveCamera={latest_item_on_stack.openedFromMap}
					chateau={latest_item_on_stack.data.chateau_id}
					stop_id={latest_item_on_stack.data.stop_id}
					initial_is_now={latest_item_on_stack.data.is_now}
					initial_selected_unix_time={latest_item_on_stack.data.selected_unix_time}
				/>
			{/key}
		{/await}
	{/if}

	{#if latest_item_on_stack.data instanceof OsmStationStack}
		{#await import('$components/OsmStationScreen.svelte') then { default: OsmStationScreen }}
			{#key latest_item_on_stack.data.osm_id}
				<OsmStationScreen
					preserveCamera={latest_item_on_stack.openedFromMap}
					osm_id={latest_item_on_stack.data.osm_id}
					stationName={latest_item_on_stack.data.name}
					stationLat={latest_item_on_stack.data.lat}
					stationLon={latest_item_on_stack.data.lon}
					initial_is_now={latest_item_on_stack.data.is_now}
					initial_selected_unix_time={latest_item_on_stack.data.selected_unix_time}
				/>
			{/key}
		{/await}
	{/if}

	{#if latest_item_on_stack.data instanceof VehicleSelectedStack}
		<div class="flex h-full flex-col px-4 py-2 sm:px-2 lg:px-4">
			<HomeButton />
			<p>Tripless vehicle selected</p>
			<p>
				Chateau: <span class="font-mono text-semibold"
					>{latest_item_on_stack.data.chateau_id}</span
				>
			</p>
			<p>
				Vehicle ID: <span class="font-mono text-semibold"
					>{latest_item_on_stack.data.vehicle_id}</span
				>
			</p>
			<VehicleInfo
				chateau={latest_item_on_stack.data.chateau_id}
				label={latest_item_on_stack.data.vehicle_id}
				route_id={null}
			/>
		</div>
	{/if}

	{#if latest_item_on_stack.data instanceof SingleTrip}
		<HomeButton />
		<SingleTripInfo
			{usunits}
			{darkMode}
			routetype={latest_item_on_stack.data.route_type}
			trip_selected={latest_item_on_stack.data}
		/>
	{/if}

	{#if latest_item_on_stack.data instanceof OsmItemStack}
		<HomeButton />
		{#key latest_item_on_stack.data.osm_class + '/' + latest_item_on_stack.data.osm_id}
			<OsmItemInfo
				osm_class={latest_item_on_stack.data.osm_class}
				osm_id={latest_item_on_stack.data.osm_id}
				osm_type={latest_item_on_stack.data.osm_type}
				initial_name={latest_item_on_stack.data instanceof OsmSearchResultStack ? latest_item_on_stack.data.name : ''}
				initial_address={latest_item_on_stack.data instanceof OsmSearchResultStack ? latest_item_on_stack.data.address : ''}
				initial_lat={latest_item_on_stack.data instanceof OsmSearchResultStack ? latest_item_on_stack.data.lat : null}
				initial_lon={latest_item_on_stack.data instanceof OsmSearchResultStack ? latest_item_on_stack.data.lon : null}
			/>
		{/key}
	{/if}

	{#if latest_item_on_stack.data instanceof RouteStack}
		<HomeButton />
		{#key latest_item_on_stack}
			<RouteScreen {darkMode} routestack={latest_item_on_stack.data} />
		{/key}
	{/if}
{:else}
	<div class="flex h-full flex-col py-1">
		<div class="flex h-full flex-col select-text">
			

			<NearbyDepartures
				{usunits}
				{darkMode}
				initial_is_now={true}
				initial_selected_unix_time={Date.now() / 1000}
			/>
		</div>
	</div>
{/if}
