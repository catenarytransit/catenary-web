<script lang="ts">
	import TimeDiff from './TimeDiff.svelte';

	import BullseyeArrow from './svg_icons/bullseye_arrow.svelte';
	import DelayDiff from './DelayDiff.svelte';
	import { _ } from 'svelte-i18n';
	import Clock from './Clock.svelte';
	import { stopEventTimes } from '$lib/features/departures/eventTimes';
	import { SingleTrip, StackInterface } from './stackenum';
	import { data_stack_store } from '../globalstores';
	import StationScreenRouteBadge from './StationScreenRouteBadge.svelte';
	import db_train_lookup from '../fernverkehr_2026_train_lookup.json';

	export let event: any;
	export let data_from_server: any;
	export let current_time: number;
	export let show_seconds: boolean;
	export let use_symbol_sign: boolean = false;
	export let timezone: string = 'UTC';
	export let show_timediff: boolean = true;
	export let show_agency_name: boolean = true;
	export let eurostyle: boolean = false;
	export let swiss_style: boolean = false;
	export let eventAlerts: any[] = [];

	$: times = stopEventTimes(event, event.last_stop);
	$: shared_rt_time = times.realtime;
	$: shared_scheduled_time = times.scheduled;

	$: routeDef = data_from_server.routes?.[event.chateau]?.[event.route_id];
	$: agencyId = routeDef?.agency_id;
	$: agencyName = data_from_server.agencies?.[event.chateau]?.[agencyId]?.agency_name;

	// Complex condition for showing route name from StopScreen logic
	// event.chateau !== 'nationalrailuk' || ['TW', 'ME', 'LO', 'XR', 'HX'].includes(agency_id_local)
	$: show_route_name =
		event.chateau !== 'nationalrailuk' || ['TW', 'ME', 'LO', 'XR', 'HX'].includes(agencyId);

	$: is_db_fernverkehr =
		event.chateau === 'deutschland' &&
		agencyId &&
		['12681', '13557', '10918'].includes(agencyId.toString());
	$: trip_short_name_no_zeros = event.trip_short_name
		? event.trip_short_name.replace(/^0+/, '')
		: null;
	$: db_train_data =
		is_db_fernverkehr && trip_short_name_no_zeros
			? (db_train_lookup as Record<string, any[]>)[trip_short_name_no_zeros]
			: null;
	$: db_display_name = db_train_data ? db_train_data[0].display_name : event.trip_short_name;
</script>

<tr
	class="border-b border-gray-300 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer"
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
	<!-- Leftmost: Route Name -->
	{#if swiss_style}
		<td class="px-1 py-0.5 w-[40px] align-middle text-left">
			{#if is_db_fernverkehr}
				<span class="font-bold text-sm whitespace-nowrap">{db_display_name}</span>
			{:else if show_route_name && routeDef?.short_name}
				<StationScreenRouteBadge
					{routeDef}
					chateau={event.chateau}
					remove_line={true}
					extra_classes="inline-block min-w-[24px]"
				/>
			{/if}
		</td>
	{/if}

	<!-- Left: Time (Vertical Stack) -->
	<td class="px-2 py-2 w-[80px] align-middle">
		<div class="flex flex-col items-end justify-center text-right tabular-nums">
			{#if event.trip_cancelled}
				<span class="text-red-500 font-semibold text-xs">{$_('cancelled')}</span>
				<div class="line-through opacity-70 text-xs">
					<Clock {timezone} time_seconds={shared_scheduled_time ?? shared_rt_time} {show_seconds} />
				</div>
			{:else if event.trip_deleted}
				<span class="text-red-500 font-semibold text-xs">{$_('deleted')}</span>
				<div class="line-through opacity-70 text-xs">
					<Clock {timezone} time_seconds={shared_scheduled_time ?? shared_rt_time} {show_seconds} />
				</div>
			{:else if event.stop_cancelled}
				<span class="text-red-500 font-semibold text-xs">{$_('stop_cancelled')}</span>
				<div class="line-through opacity-70 text-xs">
					<Clock {timezone} time_seconds={shared_scheduled_time ?? shared_rt_time} {show_seconds} />
				</div>
			{:else if shared_rt_time}
				<!-- Vertical Mode: Scheduled -> Delay -> Realtime -->
				{#if shared_rt_time != shared_scheduled_time}
					{#if shared_scheduled_time != null}
						<span class="text-gray-600 dark:text-gray-400 line-through">
							<Clock {timezone} time_seconds={shared_scheduled_time} {show_seconds} />
						</span>
					{/if}
					<span
						class={`text-seashore dark:text-seashoredark font-medium ${shared_rt_time < current_time / 1000 ? 'opacity-70' : ''}`}
					>
						<Clock {timezone} time_seconds={shared_rt_time} {show_seconds} />
					</span>
					{#if shared_scheduled_time}
						<DelayDiff
							diff={shared_rt_time - shared_scheduled_time}
							{show_seconds}
							{use_symbol_sign}
						/>
					{/if}
				{:else}
					<!-- On Time (Vertical) - Just show Clock -->
					<span
						class={`text-seashore dark:text-seashoredark font-medium ${shared_rt_time < current_time / 1000 ? 'opacity-70' : ''}`}
					>
						<Clock {timezone} time_seconds={shared_rt_time} {show_seconds} />
					</span>
				{/if}
			{:else}
				<div
					class={`${shared_scheduled_time != null && shared_scheduled_time < current_time / 1000 ? 'opacity-70' : ''}`}
				>
					<Clock {timezone} time_seconds={shared_scheduled_time} {show_seconds} />
				</div>
			{/if}
		</div>
	</td>

	<!-- Middle: Route Name for Eurostyle -->
	{#if eurostyle && !swiss_style}
		<td class="px-1 py-0.5 w-[40px] align-middle text-left">
			{#if is_db_fernverkehr}
				<span class="font-bold text-sm whitespace-nowrap">{db_display_name}</span>
			{:else if show_route_name && routeDef?.short_name}
				<StationScreenRouteBadge
					{routeDef}
					chateau={event.chateau}
					remove_line={true}
					extra_classes="inline-block min-w-[24px]"
				/>
			{/if}
		</td>
	{/if}

	<!-- Middle: Info -->
	<td class="px-2 py-2 align-top">
		<div class="flex flex-col justify-start">
			<div class="flex flex-row items-center gap-2 mb-1">
				<div class="text-base font-medium font-normal leading-tight">
					{#if event.final_station_name}
						<span class="mr-1">{event.final_station_name}{' '}</span>
					{/if}
					{event.headsign}
					{#if event.trip_short_name && !is_db_fernverkehr}
						<span class="ml-1">{event.trip_short_name}</span>
					{/if}
					{#if eventAlerts.length > 0}
						<span class="inline-block align-middle ml-1">
							<img src="/icons/service_alert.svg" alt="" class="w-3.5 h-3.5" />
						</span>
					{/if}
				</div>
			</div>

			<div
				class="flex flex-row text-sm text-gray-600 dark:text-gray-400 gap-2 items-center flex-wrap"
			>
				{#if is_db_fernverkehr && !eurostyle && !swiss_style}
					<span class="font-bold text-sm whitespace-nowrap">{db_display_name}</span>
				{:else if show_route_name && routeDef && !eurostyle && !swiss_style}
					<StationScreenRouteBadge {routeDef} chateau={event.chateau} fallback_long_name={true} />
				{/if}

				{#if show_agency_name && event.chateau === 'nationalrailuk' && (agencyId === 'GN' || agencyName?.trim().toLowerCase() === 'great northern')}
					<img src="/agencyicons/GN-logo.svg" alt="Great Northern" class="h-4 inline-block" />
					<span class="ml-1">Great Northern</span>
				{:else if agencyName && show_agency_name}
					{#if agencyId === 'GWR' || agencyName?.trim().toLowerCase() === 'gwr'}
						<img
							src="/agencyicons/GreaterWesternRailway.svg"
							alt={agencyName}
							class="h-4 inline-block dark:hidden"
						/>
						<img
							src="/agencyicons/GreaterWesternRailwayBrighter.svg"
							alt={agencyName}
							class="h-4 hidden dark:inline-block"
						/>
						<span class="ml-1">Great Western Railway</span>
					{:else if agencyName?.trim().toLowerCase() === 'london overground'}
						<img
							src="/agencyicons/uk-london-overground.svg"
							alt={agencyName}
							class="h-4 inline-block"
						/>
					{:else if agencyId === 'CC' || agencyName?.trim().toLowerCase() === 'c2c'}
						<img src="/agencyicons/c2c_logo.svg" alt={agencyName} class="h-4 inline-block" />
						<span class="ml-1">c2c</span>
					{:else if agencyName?.trim().toLowerCase() === 'elizabeth line'}
						<img
							src="/agencyicons/Elizabeth_line_roundel.png"
							alt={agencyName}
							class="h-4 inline-block"
						/>
					{:else}
						<span class="text-[10px] leading-none">{agencyName}</span>
					{/if}
				{/if}
			</div>
		</div>
	</td>

	<!-- Right: Platform -->
	<td class="px-2 py-2 text-right w-[50px] align-middle">
		{#if event.platform_string_realtime}
			<span class=" px-2 py-1 text-sm font-bold inline-block">
				{event.platform_string_realtime
					.replace('Track', '')
					.replace('platform', '')
					.replace('Platform', '')
					.trim()}
			</span>
		{/if}
	</td>
</tr>
