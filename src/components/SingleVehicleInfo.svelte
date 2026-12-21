<script lang="ts">
    import { onMount } from 'svelte';
    import { SingleTrip, type VehicleSelectedStack } from './stackenum';
    import SingleTripInfo from './SingleTripInfo.svelte';
    import VehicleInfo from './vehicle_info.svelte';
    import { connectVehicleTracking, disconnectVehicleTracking, ramonda_followed_vehicle, ramonda_status } from '../ramonda_websocket';
    import { map_pointer_store } from '../globalstores';
    import { getContrastColours } from './processVehicleFeature';
    import { resetAdditionalVehicleFilter, additional_filter_for_vehicles_store } from './filterState';
    import type { TrackedVehicle } from '$lib/types/backend/ramonda';

    export let selected: VehicleSelectedStack;
    export let darkMode: boolean;
    export let usunits: boolean;
    let assigned: SingleTrip | null = null;
    let assignmentKey = '';
    // Keep the physical vehicle subscription active even while its trip screen
    // is mounted. Position-only updates must not recreate SingleTripInfo.
    function updateAssignment(value: TrackedVehicle | null) {
        if (!value) return; // a missing observation is not an explicit trip removal
        const trip = value.position.trip;
        const key = trip?.trip_id ? JSON.stringify([trip.trip_id, trip.route_id, trip.start_date, trip.start_time]) : '';
        if (key === assignmentKey) return;
        assignmentKey = key;
        assigned = trip?.trip_id ? new SingleTrip(selected.chateau_id, trip.trip_id,
            trip.route_id ?? null, trip.start_time ?? null, trip.start_date ?? null,
            value.position.vehicle?.id ?? selected.vehicle_id, value.position.route_type) : null;
    }

    $: updateAssignment($ramonda_followed_vehicle);
    $: if (!assigned) render($ramonda_followed_vehicle, $map_pointer_store, darkMode);
    function render(value: TrackedVehicle | null, map: any, dark: boolean) {
        const source = map?.getSource('livedots_context');
        const position = value?.position.position;
        if (!value || !position || !Number.isFinite(position.latitude) || !Number.isFinite(position.longitude)) {
            source?.setData({type:'FeatureCollection',features:[]});
            resetAdditionalVehicleFilter();
            return;
        }
        const color = '64748b';
        const label = value.position.vehicle?.label ?? value.position.vehicle?.id ?? selected.vehicle_id ?? '';
        source?.setData({ type:'FeatureCollection', features:[{
            type:'Feature', id:'livedots_context-' + selected.chateau_id + '-' + value.entity_id,
            geometry:{type:'Point',coordinates:[position.longitude,position.latitude]},
            properties:{chateau:selected.chateau_id, rt_id:value.entity_id, route_type:value.position.route_type,
                vehicleIdLabel:label, maptag:label, color, text_color:'ffffff', ...getContrastColours(color,dark)}
        }] });
        if (source) additional_filter_for_vehicles_store.set(['all',['!',['all',
            ['==',['get','chateau'],selected.chateau_id],['==',['get','rt_id'],value.entity_id]]]]);
    }
    onMount(() => {
        connectVehicleTracking(selected.chateau_id, { vehicle_id: selected.vehicle_id, gtfs_rt_id: selected.gtfs_id || null });
        return () => {
            disconnectVehicleTracking();
            ($map_pointer_store?.getSource('livedots_context') as any)?.setData({ type:'FeatureCollection',features:[] });
            resetAdditionalVehicleFilter();
        };
    });
</script>

{#if assigned}
    {#key assignmentKey}
        <SingleTripInfo {darkMode} {usunits} trip_selected={assigned} />
    {/key}
{:else}
    <div class="flex flex-col gap-2 px-4 py-2">
        <h2 class="font-semibold">Vehicle {$ramonda_followed_vehicle?.position.vehicle?.label ?? selected.vehicle_id ?? selected.gtfs_id}</h2>
        {#if $ramonda_followed_vehicle}
            <p class="text-sm">No assigned trip</p>
            {#if $ramonda_followed_vehicle.position.position?.speed != null}
                <p class="text-sm">{($ramonda_followed_vehicle.position.position.speed * (usunits ? 2.23694 : 3.6)).toFixed(1)} {usunits ? 'mph' : 'km/h'}</p>
            {/if}
        {:else}
            <p class="text-sm">{$ramonda_status === 'connected' ? 'Waiting for vehicle position' : 'Connecting to realtime data'}</p>
        {/if}
        {#if selected.vehicle_id}
            <VehicleInfo chateau={selected.chateau_id} label={selected.vehicle_id} route_id={null}/>
        {/if}
    </div>
{/if}
