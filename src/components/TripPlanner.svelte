<script context="module" lang="ts">
	// Each navigation entry owns its cache; popping it lets the session be collected.
	const sessions = new WeakMap<TripPlannerStack, PlannerSession>();
	interface PlannerSession {
		origin: string; destination: string;
		originSelection: DirectionsLocation | null; destinationSelection: DirectionsLocation | null;
		departure: number; departNow: boolean; timeMode: 'depart' | 'arrive';
		streetMode: StreetMode; walkingPace: number; cyclingSpeed: number;
		transitModes: TransitMode[]; transitModesExpanded: boolean;
		travelOptionsExpanded: boolean; maxPreTransitMinutesOverride: number | null;
		maxPostTransitMinutesOverride: number | null; maxDirectMinutes: number;
		routes: EdelweissItinerary[]; selectedRoute: number; expandedRoute: number | null;
		detailsIndex: number | null; previousPageCursor: string | null; nextPageCursor: string | null;
		originalRouteQuery: EdelweissRouteQuery | null;
		routePages: EdelweissPage[]; earlierPages: EdelweissPage[]; laterPages: EdelweissPage[];
		routingError: string; detailsScrollTop: number; expandedStops: Record<number, boolean>;
		transferRoute: number | null;
	}
</script>

<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { fly, slide } from 'svelte/transition';
	import { flip } from 'svelte/animate';
	import { Marker, type Map as MapLibreMap } from 'maplibre-gl';
	import { get } from 'svelte/store';
	import { data_stack_store, geolocation_store, map_pointer_store } from '$root/globalstores';
	import { TripPlannerStack } from '$components/stackenum';
	import { resolveDepartureUnixSeconds, type EdelweissItinerary, isValidPoint, DEFAULT_STREET_ROUTING_SETTINGS, DEFAULT_DIRECT_TRAVEL_TIME_SECONDS, defaultTransitAccessTimeSeconds, formatWalkingPace, walkingPaceToKilometresPerHour, walkingPaceToSliderPosition, walkingSliderPositionToPace, WALKING_PACE_MIN_SECONDS_PER_KM, WALKING_PACE_MAX_SECONDS_PER_KM, type StreetMode, TRANSIT_MODES, type TransitMode } from '$lib/features/directions/edelweiss';
	import DatePicker from '$components/DatePicker.svelte';
	import JourneySkeleton from '$components/JourneySkeleton.svelte';
	import { _ } from 'svelte-i18n';
	import { createRouteQuery, pageQuery, streamEdelweissPage, mergeEdelweissPages, itineraryIdentity, newRouteRequestId, loadCompleteEdelweissPage, retainEdelweissConnection, type EdelweissPage, type EdelweissRouteQuery, type PageDirection } from '$lib/features/directions/edelweissStreaming';
	import FootpathDebugPanel from '$components/FootpathDebugPanel.svelte';
	import { footpathDebugEnabled, loadFootpathDebugPreference, type DebugStop } from '$lib/features/directions/footpathDebug';
	import TripItineraryDetails from '$components/TripItineraryDetails.svelte';
	import JourneyPreviewTimeline from '$components/JourneyPreviewTimeline.svelte';
	import { portalToMobileViewport } from '$lib/features/directions/portalToMobileViewport';
	import { activeItineraries, activeItineraryIndex, selectedTransferItineraryIndex, fitDirectionsItinerary } from '$lib/features/directions/mapRoutes';
	import { getRecentDirectionsLocations, rememberDirectionsLocation } from '$lib/features/directions/recentLocations';
	import { directionsLocationIcon } from '$lib/features/search/directionsLocationIcon';
	import {
		streamDirectionsLocations,
		setDirectionsMapSelectionHandler,
		type DirectionsLocation,
		type DirectionsSearchFocus
	} from '$lib/features/search/state/directionsSearch';

	type Field = 'origin' | 'destination';
	let origin = '';
	let destination = '';
	let originSelection: DirectionsLocation | null = null;
	let destinationSelection: DirectionsLocation | null = null;
	let activeField: Field | null = null;
	let suggestions: DirectionsLocation[] = [];
	let highlighted = -1;
	let loading = false;
	let searchError = false;
	let controller: AbortController | null = null;
	let requestId = 0;
	let routeController: AbortController | null = null;
	let routeRequestId = 0;
	let routingLoading = false;
	let routingError = '';
	let earlierLoading = false;
	let earlierInsertedIds = new Set<string>();
	let laterLoading = false;
	let previousPageCursor: string | null = null;
	let nextPageCursor: string | null = null;
	let originalRouteQuery: EdelweissRouteQuery | null = null;
	let routePages: EdelweissPage[] = [];
	let earlierPages: EdelweissPage[] = [];
	let laterPages: EdelweissPage[] = [];
	let earlierController: AbortController | null = null;
	let laterController: AbortController | null = null;
	let routes: EdelweissItinerary[] = [];
	let selectedRoute = 0;
	let expandedRoute: number | null = null;
	let detailsIndex: number | null = null;
	let debugStop: DebugStop | null = null;
	let detailsScrollTop = 0;
	let expandedStops: Record<number, boolean> = {};
	let originMarker: Marker | null = null;
	let destinationMarker: Marker | null = null;
	let markerMap: MapLibreMap | null = null;
	let departure = Math.floor(Date.now() / 1000);
	let departNow = true;
	let timeMode: 'depart' | 'arrive' = 'depart';
	let streetMode: StreetMode = DEFAULT_STREET_ROUTING_SETTINGS.mode;
	let walkingPace = DEFAULT_STREET_ROUTING_SETTINGS.walkingPaceSecondsPerKm;
	let cyclingSpeed = DEFAULT_STREET_ROUTING_SETTINGS.cyclingSpeedKmH;
	let travelOptionsExpanded = false;
	let transitModes: TransitMode[] = [...TRANSIT_MODES];
	let transitModesExpanded = false;
	const transitModeLabels: Record<TransitMode, { label: string; icon: string }> = {
		TRAIN: { label: 'routing_mode_train', icon: 'train' },
		METRO: { label: 'routing_mode_metro', icon: 'subway' },
		TRAM: { label: 'routing_mode_tram', icon: 'tram' },
		BUS: { label: 'routing_mode_bus', icon: 'directions_bus' },
		COACH: { label: 'routing_mode_coach', icon: 'airport_shuttle' },
		BOAT: { label: 'routing_mode_boat', icon: 'directions_boat' },
		FUNICULAR: { label: 'routing_mode_funicular', icon: 'train' },
		AERIAL_TRAMWAY: { label: 'routing_mode_aerial', icon: 'cable_car' }
	};
	function toggleTransitMode(mode: TransitMode): void {
		if (transitModes.includes(mode) && transitModes.length === 1) return;
		transitModes = TRANSIT_MODES.filter(item =>
			item === mode ? !transitModes.includes(item) : transitModes.includes(item));
		onSpeedCommit();
	}
	function resetTransitModes(): void {
		if (transitModes.length === TRANSIT_MODES.length) return;
		transitModes = [...TRANSIT_MODES];
		onSpeedCommit();
	}
	// Null means the mode-specific 15-minute walking / 30-minute cycling default.
	let maxPreTransitMinutesOverride: number | null = null;
	let maxPostTransitMinutesOverride: number | null = null;
	let maxDirectMinutes = DEFAULT_DIRECT_TRAVEL_TIME_SECONDS / 60;
	$: defaultTransitMinutes = defaultTransitAccessTimeSeconds(streetMode) / 60;
	$: maxPreTransitMinutes = maxPreTransitMinutesOverride ?? defaultTransitMinutes;
	$: maxPostTransitMinutes = maxPostTransitMinutesOverride ?? defaultTransitMinutes;
	$: travelOptionsCustomized =
		streetMode !== DEFAULT_STREET_ROUTING_SETTINGS.mode ||
		walkingPace !== DEFAULT_STREET_ROUTING_SETTINGS.walkingPaceSecondsPerKm ||
		cyclingSpeed !== DEFAULT_STREET_ROUTING_SETTINGS.cyclingSpeedKmH ||
		maxPreTransitMinutes !== defaultTransitMinutes ||
		maxPostTransitMinutes !== defaultTransitMinutes ||
		maxDirectMinutes !== DEFAULT_DIRECT_TRAVEL_TIME_SECONDS / 60;
	let speedChangeDebounce: ReturnType<typeof setTimeout> | null = null;
	function selectStreetMode(mode: StreetMode): void {
		if (streetMode === mode) return;
		streetMode = mode;
		void routeSelectedCoordinates();
	}
	function onSpeedInput(): void {
		if (speedChangeDebounce !== null) clearTimeout(speedChangeDebounce);
		speedChangeDebounce = setTimeout(() => {
			speedChangeDebounce = null;
			void routeSelectedCoordinates();
		}, 300);
	}
	function onSpeedCommit(): void {
		if (speedChangeDebounce !== null) {
			clearTimeout(speedChangeDebounce);
			speedChangeDebounce = null;
		}
		void routeSelectedCoordinates();
	}
	const stackData = get(data_stack_store).at(-1)?.data;
	if (stackData instanceof TripPlannerStack) {
		timeMode = stackData.timeMode === 'arrive' ? 'arrive' : 'depart';
		if (typeof stackData.departure === 'number' && Number.isFinite(stackData.departure) && stackData.departure > 0) {
			departure = Math.floor(stackData.departure);
			departNow = false;
		}
		if (stackData.fromLat != null && stackData.fromLon != null && isValidPoint({lat:stackData.fromLat, lon:stackData.fromLon})) {
			originSelection = { key:'url:from', kind:'place', name:stackData.fromName || 'Start', address:'', lat:stackData.fromLat, lon:stackData.fromLon };
			origin = originSelection.name;
		}
		if (stackData.toLat != null && stackData.toLon != null && isValidPoint({lat:stackData.toLat, lon:stackData.toLon})) {
			destinationSelection = { key:'url:to', kind:'place', name:stackData.toName || 'Destination', address:'', lat:stackData.toLat, lon:stackData.toLon };
			destination = destinationSelection.name;
		}
	}

	const cachedSession = stackData instanceof TripPlannerStack ? sessions.get(stackData) : undefined;
	if (cachedSession) {
		({
			origin, destination, originSelection, destinationSelection, departure,
			departNow, timeMode, streetMode, walkingPace, cyclingSpeed, transitModes, transitModesExpanded,
			travelOptionsExpanded, maxPreTransitMinutesOverride, maxPostTransitMinutesOverride, maxDirectMinutes, routes,
			selectedRoute, expandedRoute, detailsIndex, previousPageCursor, nextPageCursor,
			originalRouteQuery, routePages, earlierPages, laterPages, routingError,
			detailsScrollTop, expandedStops
		} = cachedSession);
		activeItineraries.set(routes);
		activeItineraryIndex.set(selectedRoute);
		selectedTransferItineraryIndex.set(cachedSession.transferRoute);
	}

	// Synthetic labels are translated for display, not stored in URLs or recent locations.
	function displayLocationName(location: DirectionsLocation, translate: typeof $_): string {
		if (location.key === 'user:location') return translate('routing_your_location');
		if (/^map:(coordinate|origin|destination):/.test(location.key)) return translate('routing_dropped_pin');
		if (location.key.startsWith('url:')) {
			if (location.name === 'Dropped pin') return translate('routing_dropped_pin');
			if (location.name === 'Your location') return translate('routing_your_location');
			if (location.key === 'url:from' && location.name === 'Start') return translate('routing_start');
			if (location.key === 'url:to' && location.name === 'Destination') return translate('routing_destination');
		}
		return location.name;
	}

	function makeEndpointMarker(field: Field, map: MapLibreMap, selected: DirectionsLocation): Marker {
		const element = document.createElement('img');
		element.src = field === 'origin' ? '/icons/start_point.svg' : '/icons/end_point.svg';
		element.alt = field === 'origin' ? $_('routing_start') : $_('routing_destination');
		element.draggable = false;
		element.style.width = '16px';
		element.style.height = '16px';
		element.style.cursor = 'grab';
		// MapLibre requires a position before the marker is added to the map.
		const marker = new Marker({ element, draggable: true, anchor: 'center' })
			.setLngLat([selected.lon, selected.lat])
			.addTo(map);
		marker.on('dragend', () => {
			const { lat, lng: lon } = marker.getLngLat();
			if (!isValidPoint({ lat, lon })) return;
			const updated: DirectionsLocation = {
				key: 'map:' + field + ':' + lat + ',' + lon,
				kind: 'place',
				name: 'Dropped pin',
				address: '',
				lat, lon
			};
			if (field === 'origin') {
				originSelection = updated;
				origin = updated.name;
			} else {
				destinationSelection = updated;
				destination = updated.name;
			}
			requestId++;
			cancelSearch();
			activeField = null;
			suggestions = [];
			updateUrl();
			void routeSelectedCoordinates();
		});
		return marker;
	}

	function syncEndpointMarkers(): void {
		const map = get(map_pointer_store);
		if (map !== markerMap) {
			originMarker?.remove();
			destinationMarker?.remove();
			originMarker = null;
			destinationMarker = null;
			markerMap = map;
		}
		if (!map) return;
		for (const field of ['origin', 'destination'] as const) {
			const selected = field === 'origin' ? originSelection : destinationSelection;
			let marker = field === 'origin' ? originMarker : destinationMarker;
			if (!selected || !isValidPoint(selected)) {
				marker?.remove();
				if (field === 'origin') originMarker = null;
				else destinationMarker = null;
				continue;
			}
			if (!marker) {
				marker = makeEndpointMarker(field, map, selected);
				if (field === 'origin') originMarker = marker;
				else destinationMarker = marker;
			} else {
				// Update markers when suggestions, dragged points, or swapped endpoints change.
				marker.setLngLat([selected.lon, selected.lat]);
			}
		}
	}

	onMount(() => {
		const releaseEdelweiss = retainEdelweissConnection();
		loadFootpathDebugPreference();
		setDirectionsMapSelectionHandler((location) => {
			if (!activeField) return false;
			chooseSuggestion(location);
			return true;
		});
		const unsubscribe = map_pointer_store.subscribe(() => syncEndpointMarkers());
		return () => {
			setDirectionsMapSelectionHandler(null);
			releaseEdelweiss();
			unsubscribe();
			originMarker?.remove();
			destinationMarker?.remove();
			originMarker = null;
			destinationMarker = null;
			markerMap = null;
		};
	});

	function updateUrl(): void {
		data_stack_store.update((stack) => {
			const top = stack.at(-1);
			if (top?.data instanceof TripPlannerStack) {
				const data = top.data;
				data.fromLat = originSelection?.lat ?? null;
				data.fromLon = originSelection?.lon ?? null;
				data.fromName = originSelection?.name ?? null;
				data.toLat = destinationSelection?.lat ?? null;
				data.toLon = destinationSelection?.lon ?? null;
				data.toName = destinationSelection?.name ?? null;
				// Null represents live "Now" so a shared directions URL stays current.
				data.departure = departNow ? null : Math.floor(departure);
				data.timeMode = timeMode;
				return [...stack];
			}
			return stack;
		});
	}

	function clearRoutes(): void {
		routeRequestId++;
		earlierController?.abort();
		laterController?.abort();
		earlierController = null;
		laterController = null;
		earlierLoading = false;
		earlierInsertedIds = new Set<string>();
		laterLoading = false;
		previousPageCursor = null;
		nextPageCursor = null;
		originalRouteQuery = null;
		routePages = [];
		earlierPages = [];
		laterPages = [];
		routeController?.abort();
		routeController = null;
		routingLoading = false;
		routingError = '';
		routes = [];
		selectedRoute = 0;
		expandedRoute = null;
		detailsIndex = null;
		debugStop = null;
		activeItineraries.set([]);
		activeItineraryIndex.set(0);
		selectedTransferItineraryIndex.set(null);
	}

	/** Only new earlier connections enter from slightly above; existing cards shift using FLIP. */
	function earlierEntryMotion(itinerary: EdelweissItinerary): { y: number; duration: number } {
		return earlierInsertedIds.has(itineraryIdentity(itinerary))
			? { y: -16, duration: 240 }
			: { y: 0, duration: 0 };
	}

	/** Recompute visible rows from full replacement snapshots, keeping the selected journey by ID. */
	function refreshRoutes(): void {
		const selectedId = routes[selectedRoute] ? itineraryIdentity(routes[selectedRoute]) : null;
		const expandedId = expandedRoute !== null && routes[expandedRoute] ? itineraryIdentity(routes[expandedRoute]) : null;
		const detailId = detailsIndex !== null && routes[detailsIndex] ? itineraryIdentity(routes[detailsIndex]) : null;
		const updated = mergeEdelweissPages([...earlierPages, ...routePages, ...laterPages]);
		routes = updated;
		selectedRoute = Math.max(0, selectedId ? updated.findIndex(item => itineraryIdentity(item) === selectedId) : 0);
		expandedRoute = expandedId ? updated.findIndex(item => itineraryIdentity(item) === expandedId) : updated.length ? 0 : null;
		if (expandedRoute !== null && expandedRoute < 0) expandedRoute = null;
		detailsIndex = detailId ? updated.findIndex(item => itineraryIdentity(item) === detailId) : null;
		if (detailsIndex !== null && detailsIndex < 0) detailsIndex = null;
		activeItineraries.set(updated);
		activeItineraryIndex.set(selectedRoute);
	}

	async function routeSelectedCoordinates(): Promise<void> {
		clearRoutes();
		if (!originSelection || !destinationSelection) return;
		const id = ++routeRequestId;
		const current = new AbortController();
		routeController = current;
		routingLoading = true;
		try {
			const base = createRouteQuery(
				originSelection, destinationSelection,
				resolveDepartureUnixSeconds(departure, departNow),
				timeMode === 'arrive',
				{
					mode: streetMode,
					transitModes,
					walkingPaceSecondsPerKm: walkingPace,
					cyclingSpeedKmH: cyclingSpeed,
					maxPreTransitTimeSeconds: maxPreTransitMinutes * 60,
					maxPostTransitTimeSeconds: maxPostTransitMinutes * 60,
					maxDirectTimeSeconds: maxDirectMinutes * 60
				}
			);
			originalRouteQuery = base;
			const requestId = newRouteRequestId();
			const direction: PageDirection = timeMode === 'arrive' ? 'before' : 'after';
			let fitted = false;
			await streamEdelweissPage(pageQuery(base, direction), requestId, current.signal, (page) => {
				if (current.signal.aborted || id !== routeRequestId) return;
				routePages = [page]; // Replace, never append, successive WebSocket snapshots.
				// Earlier pagination may finish while the initial stream is still running.
				if (earlierPages.length === 0) previousPageCursor = page.previousPageCursor;
				nextPageCursor = page.nextPageCursor;
				refreshRoutes();
				if (!fitted && routes.length) {
					fitted = true;
					const map = get(map_pointer_store);
					if (map) fitDirectionsItinerary(map, routes[0]);
				}
			});
		} catch (error) {
			if (!current.signal.aborted && id === routeRequestId)
				routingError = error instanceof Error ? error.message : String(error);
		} finally {
			if (id === routeRequestId) routingLoading = false;
		}
	}

	/** The backend's cursors are query-bound, stateless and safe across new sockets. */
	async function loadConnections(direction: PageDirection): Promise<void> {
		const earlier = direction === 'before';
		const cursor = earlier ? previousPageCursor : nextPageCursor;
		if (!cursor || !originalRouteQuery || earlierLoading || laterLoading || (routingLoading && (!earlier || routes.length === 0))) return;
		const id = routeRequestId;
		const controller = new AbortController();
		if (earlier) {
			earlierController = controller;
			earlierLoading = true;
		} else {
			laterController = controller;
			laterLoading = true;
		}
		const requestId = newRouteRequestId();
		const base = originalRouteQuery;
		const previous = cursor;
		try {
			const query = pageQuery(base, direction, cursor);
			if (earlier) {
				// Do not publish intermediate snapshots for earlier pages: displaying the
				// authoritative completed page in one update makes all four new cards
				// enter together, instead of jumping down with each PONG sweep.
				const page = await loadCompleteEdelweissPage(query, requestId, controller.signal);
				if (controller.signal.aborted || routeRequestId !== id) return;
				const existingIds = new Set(routes.map(itineraryIdentity));
				earlierInsertedIds = new Set(
					page.itineraries.map(itineraryIdentity).filter(itemId => !existingIds.has(itemId))
				);
				earlierPages = [...earlierPages.filter(item => item.requestId !== requestId), page];
				previousPageCursor = page.previousPageCursor === previous ? null : page.previousPageCursor;
				refreshRoutes();
			} else {
				// Later results continue to stream progressively with skeleton placeholders.
				await streamEdelweissPage(query, requestId, controller.signal, (page) => {
					if (controller.signal.aborted || routeRequestId !== id) return;
					laterPages = [...laterPages.filter(item => item.requestId !== requestId), page];
					nextPageCursor = page.nextPageCursor === previous ? null : page.nextPageCursor;
					refreshRoutes();
				});
			}
		} catch (error) {
			if (!controller.signal.aborted && id === routeRequestId)
				routingError = error instanceof Error ? error.message : String(error);
		} finally {
			if (routeRequestId === id) {
				if (earlier) {
					earlierLoading = false;
					earlierController = null;
				} else {
					laterLoading = false;
					laterController = null;
				}
			}
		}
	}

	async function onDepartureChange(): Promise<void> {
		// DatePicker binds its edited value and emits a change event; consume the
		// committed value before persisting or sending the next route request.
		await tick();
		updateUrl();
		void routeSelectedCoordinates();
	}

	function chooseTimeMode(mode: 'depart' | 'arrive'): void {
		if (timeMode === mode) return;
		timeMode = mode;
		updateUrl();
		void routeSelectedCoordinates();
	}

	function showRoute(index: number): void {
		expandedRoute = expandedRoute === index ? null : index;
		selectedRoute = index;
		activeItineraryIndex.set(index);
		selectedTransferItineraryIndex.set(index);
		const map = get(map_pointer_store);
		if (map && routes[index]) fitDirectionsItinerary(map, routes[index]);
	}


	function openDetails(index: number): void {
		if (!routes[index]) return;
		detailsIndex = index;
		detailsScrollTop = 0;
		expandedStops = {};
	}

	function cancelSearch(): void {
		controller?.abort();
		controller = null;
		loading = false;
	}

	function getFocus(): DirectionsSearchFocus {
		const map = get(map_pointer_store);
		const center = map?.getCenter();
		const user = get(geolocation_store);
		return {
			mapLat: center?.lat ?? 0,
			mapLon: center?.lng ?? 0,
			mapZoom: map?.getZoom() ?? 2,
			...(user?.coords ? {
				userLat: user.coords.latitude,
				userLon: user.coords.longitude
			} : {})
		};
	}


	function emptyFieldSuggestions(field: Field): DirectionsLocation[] {
		const result: DirectionsLocation[] = [];
		const focus = getFocus();
		const originIsUserLocation = originSelection?.key === 'user:location';
		if (!(field === 'destination' && originIsUserLocation) &&
			Number.isFinite(focus.userLat) && Number.isFinite(focus.userLon)) {
			result.push({
				key: 'user:location',
				kind: 'place',
				name: 'Your location',
				address: '',
				lat: focus.userLat!,
				lon: focus.userLon!
			});
		}
		const other = field === 'origin' ? destinationSelection : originSelection;
		for (const item of getRecentDirectionsLocations()) {
			if (other && item.lat === other.lat && item.lon === other.lon) continue;
			result.push(item);
		}
		return result;
	}

	function querySuggestions(field: Field): void {
		cancelSearch();
		activeField = field;
		highlighted = -1;
		suggestions = [];
		searchError = false;
		const selected = field === 'origin' ? originSelection : destinationSelection;
		const text = (selected ? displayLocationName(selected, $_) : field === 'origin' ? origin : destination).trim();
		const id = ++requestId;
		if (!text) {
			suggestions = emptyFieldSuggestions(field);
			return;
		}
		loading = true;
		const current = new AbortController();
		controller = current;
		void streamDirectionsLocations(text, getFocus(), current.signal, (items) => {
			if (id === requestId && !current.signal.aborted) {
				suggestions = items;
				highlighted = -1;
			}
		}).catch((error) => {
			if (!current.signal.aborted && id === requestId) {
				searchError = true;
				console.error('Directions location search failed', error);
			}
		}).finally(() => {
			if (id === requestId) loading = false;
		});
	}

	function updateField(field: Field, value: string): void {
		if (field === 'origin') {
			origin = value;
			originSelection = null;
		} else {
			destination = value;
			destinationSelection = null;
		}
		clearRoutes();
		syncEndpointMarkers();
		updateUrl();
		querySuggestions(field);
	}

	function swapEndpoints(): void {
		requestId++;
		cancelSearch();
		activeField = null;
		suggestions = [];
		highlighted = -1;
		searchError = false;
		const previousOrigin = origin;
		const previousOriginSelection = originSelection;
		origin = destination;
		originSelection = destinationSelection;
		destination = previousOrigin;
		destinationSelection = previousOriginSelection;
		clearRoutes();
		syncEndpointMarkers();
		updateUrl();
		void routeSelectedCoordinates();
	}

	function chooseSuggestion(item: DirectionsLocation): void {
		rememberDirectionsLocation(item);
		if (activeField === 'origin') {
			origin = item.name;
			originSelection = item;
		} else if (activeField === 'destination') {
			destination = item.name;
			destinationSelection = item;
		}
		requestId++;
		cancelSearch();
		activeField = null;
		suggestions = [];
		highlighted = -1;
		syncEndpointMarkers();
		updateUrl();
		void routeSelectedCoordinates();
	}

	function handleKeydown(event: KeyboardEvent, field: Field): void {
		if (event.key === 'Escape') {
			activeField = null;
			requestId++;
			cancelSearch();
			return;
		}
		if (activeField !== field || !suggestions.length) return;
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			highlighted = (highlighted + 1) % suggestions.length;
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			highlighted = (highlighted - 1 + suggestions.length) % suggestions.length;
		} else if (event.key === 'Enter' && highlighted >= 0) {
			event.preventDefault();
			chooseSuggestion(suggestions[highlighted]);
		}
	}

	function closeDirections(): void {
		clearRoutes();
		requestId++;
		cancelSearch();
		data_stack_store.update((stack) =>
			stack[stack.length - 1]?.data instanceof TripPlannerStack ? stack.slice(0, -1) : stack
		);
	}

	onDestroy(() => {
		// Save before cleanup clears results and aborts outstanding streams.
		if (stackData instanceof TripPlannerStack && get(data_stack_store).some(entry => entry.data === stackData)) {
			sessions.set(stackData, {
				origin, destination, originSelection, destinationSelection, departure,
				departNow, timeMode, streetMode, walkingPace, cyclingSpeed, transitModes, transitModesExpanded,
				travelOptionsExpanded, maxPreTransitMinutesOverride, maxPostTransitMinutesOverride, maxDirectMinutes, routes,
				selectedRoute, expandedRoute, detailsIndex, previousPageCursor, nextPageCursor,
				originalRouteQuery, routePages, earlierPages, laterPages, routingError,
				detailsScrollTop, expandedStops, transferRoute: get(selectedTransferItineraryIndex)
			});
		}
		if (speedChangeDebounce !== null) clearTimeout(speedChangeDebounce);
		clearRoutes();
		requestId++;
		cancelSearch();
	});
	if (!cachedSession && originSelection && destinationSelection) void routeSelectedCoordinates();
</script>

<svelte:head>
	<link rel="preload" as="image" href="/icons/bus-right-fill-color.svg" />
	<link rel="preload" as="image" href="/icons/metro-right-fill-color.svg" />
	<link rel="preload" as="image" href="/icons/tram-right-fill-color.svg" />
	<link rel="preload" as="image" href="/icons/train-right-fill-color.svg" />
	<link rel="preload" as="image" href="/icons/sbb/SBB_IC_Logo.svg" />
	<link rel="preload" as="image" href="/icons/sbb/SBB_IR_Logo.svg" />
	<link rel="preload" as="image" href="/icons/sbb/SBB_EC_Logo.svg" />
</svelte:head>

<section aria-label={$_('routing_directions')} class="relative flex h-full min-h-0 flex-col overflow-hidden">
	<div class="catenary-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4" class:hidden={detailsIndex !== null} aria-hidden={detailsIndex !== null}>
	<div use:portalToMobileViewport class="relative z-50 mb-4 rounded-xl bg-white text-gray-900 max-md:fixed max-md:inset-x-3 max-md:top-[max(0.5rem,env(safe-area-inset-top))] max-md:mb-0 max-md:border max-md:border-gray-200 max-md:p-3 max-md:shadow-xl dark:bg-gray-900 dark:text-white dark:max-md:border-gray-700" class:hidden={detailsIndex !== null}>
	<div class="mb-4 flex items-center justify-between max-md:mb-2">
		<h2 class="text-lg font-semibold max-md:sr-only">{$_('routing_directions')}</h2>
		<button type="button" on:click={closeDirections} aria-label={$_('routing_back')} class="inline-flex items-center gap-1 rounded-full px-2 py-1 hover:bg-gray-100 dark:hover:bg-gray-800">
			<span class="material-symbols-outlined" aria-hidden="true"><span class="max-md:hidden">close</span><span class="md:hidden">arrow_back</span></span>
			<span class="text-sm max-md:hidden">{$_('routing_exit')}</span>
			<span class="text-sm md:hidden">{$_('routing_back')}</span>
		</button>
	</div>

	<div class="relative">
		<!-- Container for inputs and connector graphics -->
		<div class="relative flex flex-col gap-2 pr-12">
			<div class="absolute bottom-0 left-0 top-0 flex w-6 flex-col items-center py-4" aria-hidden="true">
				<div class="h-3 w-3 rounded-full border-2 border-gray-600 bg-white dark:border-gray-300 dark:bg-gray-900"></div>
				<div class="w-0.5 flex-grow bg-gray-300 dark:bg-gray-600"></div>
				<div class="h-3 w-3 rounded-full border-2 border-gray-600 bg-gray-600 dark:border-gray-300 dark:bg-gray-300"></div>
			</div>

			<div class="flex items-center pl-8">
				<input
					id="routing-origin"
					type="text"
					value={originSelection ? displayLocationName(originSelection, $_) : origin}
					on:input={(event) => updateField('origin', event.currentTarget.value)}
					on:focus={() => querySuggestions('origin')}
					on:keydown={(event) => handleKeydown(event, 'origin')}
					autocomplete="off"
					aria-autocomplete="list"
					aria-expanded={activeField === 'origin'}
					aria-controls="directions-suggestions"
					placeholder={$_('routing_search_start')}
					class="w-full rounded-lg border border-gray-300 bg-transparent px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-700"
				/>
			</div>

			<div class="flex items-center pl-8">
				<input
					id="routing-destination"
					type="text"
					value={destinationSelection ? displayLocationName(destinationSelection, $_) : destination}
					on:input={(event) => updateField('destination', event.currentTarget.value)}
					on:focus={() => querySuggestions('destination')}
					on:keydown={(event) => handleKeydown(event, 'destination')}
					autocomplete="off"
					aria-autocomplete="list"
					aria-expanded={activeField === 'destination'}
					aria-controls="directions-suggestions"
					placeholder={$_('routing_search_destination')}
					class="w-full rounded-lg border border-gray-300 bg-transparent px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-700"
				/>
			</div>
			<button
				type="button"
				on:click={swapEndpoints}
				aria-label={$_('routing_swap')}
				title={$_('routing_swap')}
				class="absolute right-0 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-gray-300 bg-white text-gray-700 shadow-sm transition-colors hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:hover:bg-gray-700"
			>
				<span class="material-symbols-outlined" aria-hidden="true">swap_vert</span>
			</button>
		</div>

		<!-- Floating suggestions overlap the future routing-results area, not the input rows. -->
		{#if activeField && (loading || searchError || suggestions.length > 0)}
			<div
				id="directions-suggestions"
				role="listbox"
				aria-label={$_('routing_search_suggestions')}
				class="catenary-scroll absolute left-0 right-0 top-full z-50 mt-2 max-h-80 overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-xl dark:border-gray-700 dark:bg-gray-900"
			>
				{#each suggestions as suggestion, index (suggestion.key)}
					<button
						type="button"
						role="option"
						aria-selected={index === highlighted}
						class="flex w-full min-w-0 items-center gap-2 px-3 py-3 text-left text-sm hover:bg-gray-100 dark:hover:bg-gray-800 {index === highlighted ? 'bg-gray-100 dark:bg-gray-800' : ''}"
						on:click={() => chooseSuggestion(suggestion)}
					>
						{#if suggestion.key === 'user:location' || suggestion.key.startsWith('coordinate:')}
							<span class="material-symbols-outlined w-5 shrink-0 {suggestion.key === 'user:location' ? 'text-blue-600 dark:text-blue-400' : 'text-gray-500 dark:text-gray-300'}" aria-hidden="true">
								{suggestion.key === 'user:location' ? 'my_location' : 'grid_on'}
							</span>
						{:else}
							<img src={directionsLocationIcon(suggestion, !(activeField === 'origin' ? origin : destination).trim())} alt="" aria-hidden="true" class="h-5 w-5 shrink-0 object-contain brightness-0 dark:invert" />
						{/if}
						<span class="min-w-0 flex-1 truncate">
							<span class="font-medium">{displayLocationName(suggestion, $_)}</span>
							{#if suggestion.address}<span class="text-gray-500 dark:text-gray-400">, {suggestion.address}</span>{/if}
						</span>
					</button>
				{/each}
				{#if loading}<p class="px-3 py-2 text-xs text-gray-500" role="status">{$_('routing_search_loading')}</p>{/if}
				{#if searchError}<p class="px-3 py-2 text-xs text-red-600" role="status">{$_('routing_search_failed')}</p>{/if}
			</div>
		{/if}
	</div>
	</div>
	<div class="mt-3" role="group" aria-label={timeMode === 'arrive' ? $_('routing_arrival_datetime') : $_('routing_departure_datetime')}>
		<div class="relative mb-3 grid grid-cols-2 rounded-full bg-gray-100 p-1 dark:bg-gray-800" role="group" aria-label={timeMode === 'arrive' ? $_('routing_arrival_datetime') : $_('routing_departure_datetime')}>
			<div aria-hidden="true" class="pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-full bg-white shadow-sm transition-transform duration-200 ease-out dark:bg-gray-700 {timeMode === 'arrive' ? 'translate-x-full' : ''}"></div>
			<button type="button" aria-pressed={timeMode === 'depart'} on:click={() => chooseTimeMode('depart')}
				class="relative z-10 rounded-full px-3 py-2 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-700 {timeMode === 'depart' ? 'text-gray-950 dark:text-white' : 'text-gray-500 dark:text-gray-300'}">{$_('routing_depart_by')}</button>
			<button type="button" aria-pressed={timeMode === 'arrive'} on:click={() => chooseTimeMode('arrive')}
				class="relative z-10 rounded-full px-3 py-2 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-700 {timeMode === 'arrive' ? 'text-gray-950 dark:text-white' : 'text-gray-500 dark:text-gray-300'}">{$_('routing_arrive_by')}</button>
		</div>
		<p class="mb-1 text-sm font-medium text-gray-700 dark:text-gray-200">{timeMode === 'arrive' ? $_('routing_arrival_datetime') : $_('routing_departure_datetime')}</p>
		<DatePicker
			bind:unixTime={departure}
			bind:isNow={departNow}
			timezone="Local Time"
			on:change={onDepartureChange}
		/>
	</div>
	<!-- Compact, unobtrusive entry point immediately below the date/time picker. -->
	<div class="mt-3">
		<button
			type="button"
			on:click={() => (travelOptionsExpanded = !travelOptionsExpanded)}
			aria-expanded={travelOptionsExpanded}
			aria-controls="routing-travel-options"
			class="flex w-full items-center gap-2 rounded-xl border border-gray-200 bg-transparent px-3 py-2 text-left transition-colors hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-700 dark:border-gray-700 dark:hover:bg-gray-800"
		>
			<span class="inline-flex shrink-0 items-center gap-1" aria-hidden="true">
				<span class="inline-flex items-center -space-x-1" class:text-cyan-700={streetMode === 'WALK'} class:dark:text-cyan-300={streetMode === 'WALK'} class:font-semibold={streetMode === 'WALK'} class:text-gray-400={streetMode !== 'WALK'}>
					<span class="material-symbols-outlined text-lg">directions_walk</span>
					<span class="material-symbols-outlined text-lg">directions_run</span>
				</span>
				<span class="text-xs text-gray-400">/</span>
				<span class="material-symbols-outlined text-lg" class:text-cyan-700={streetMode === 'BIKE'} class:dark:text-cyan-300={streetMode === 'BIKE'} class:text-gray-400={streetMode !== 'BIKE'}>directions_bike</span>
			</span>
			<span class="relative min-w-0 text-sm font-medium text-gray-700 dark:text-gray-200">
				{$_('routing_speed_distance')}
				{#if travelOptionsCustomized}<span class="absolute -right-2 -top-1 h-1.5 w-1.5 rounded-full bg-blue-500" aria-hidden="true"></span>{/if}
			</span>
			<span class="material-symbols-outlined ml-auto text-lg text-gray-500 dark:text-gray-400" aria-hidden="true">{travelOptionsExpanded ? 'expand_less' : 'expand_more'}</span>
		</button>
		{#if travelOptionsExpanded}
			<div id="routing-travel-options" transition:slide={{ duration: 180 }} class="mt-2 rounded-xl border border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-800/60" aria-label={$_('routing_speed_distance')}>
				<div class="mb-3 flex items-center justify-between gap-2">
					<h3 class="text-sm font-semibold text-gray-800 dark:text-gray-100">{$_('routing_travel_options')}</h3>
					<button type="button" on:click={() => (travelOptionsExpanded = false)} aria-label={$_('routing_travel_options')} title={$_('routing_travel_options')} class="flex h-7 w-7 items-center justify-center rounded-full text-gray-500 hover:bg-gray-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-700 dark:text-gray-300 dark:hover:bg-gray-700">
						<span class="material-symbols-outlined text-lg" aria-hidden="true">keyboard_arrow_up</span>
					</button>
				</div>
				<div class="relative grid grid-cols-2 rounded-full bg-gray-200 p-1 dark:bg-gray-700" role="group" aria-label={$_('routing_travel_options')}>
					<div class="pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-full bg-white shadow-sm transition-transform duration-200 ease-out dark:bg-gray-600" class:translate-x-full={streetMode === 'BIKE'} aria-hidden="true"></div>
					<button type="button" class="relative z-10 inline-flex items-center justify-center gap-1 rounded-full px-2 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-700" class:text-gray-900={streetMode === 'WALK'} class:dark:text-white={streetMode === 'WALK'} class:text-gray-500={streetMode !== 'WALK'} aria-pressed={streetMode === 'WALK'} on:click={() => selectStreetMode('WALK')}>
						<span class="material-symbols-outlined text-xl" aria-hidden="true">directions_walk</span><span class="material-symbols-outlined text-xl" aria-hidden="true">directions_run</span>{$_('routing_walk_run')}
					</button>
					<button type="button" class="relative z-10 inline-flex items-center justify-center gap-1.5 rounded-full px-2 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-700" class:text-gray-900={streetMode === 'BIKE'} class:dark:text-white={streetMode === 'BIKE'} class:text-gray-500={streetMode !== 'BIKE'} aria-pressed={streetMode === 'BIKE'} on:click={() => selectStreetMode('BIKE')}>
						<span class="material-symbols-outlined text-xl" aria-hidden="true">directions_bike</span>{$_('routing_cycle')}
					</button>
				</div>
				<div class="mt-3 flex items-center justify-between gap-3">
					<label for="street-speed" class="text-sm font-medium text-gray-700 dark:text-gray-200">{streetMode === 'WALK' ? $_('routing_walking_pace') : $_('routing_cycling_speed')}</label>
					{#if streetMode === 'WALK'}
						<output for="street-speed" class="flex shrink-0 flex-col items-end text-sm font-semibold tabular-nums text-cyan-800 dark:text-cyan-300">
							<span>{formatWalkingPace(walkingPace)}</span>
							<span class="text-xs font-medium text-gray-500 dark:text-gray-400">{walkingPaceToKilometresPerHour(walkingPace).toFixed(1)} km/h</span>
						</output>
					{:else}
						<output for="street-speed" class="text-sm font-semibold tabular-nums text-cyan-800 dark:text-cyan-300">{cyclingSpeed.toFixed(1)} km/h</output>
					{/if}
				</div>
				{#if streetMode === 'WALK'}
					<input
						id="street-speed"
						class="mt-2 w-full accent-cyan-700 dark:accent-cyan-400"
						type="range"
						min={WALKING_PACE_MIN_SECONDS_PER_KM}
						max={WALKING_PACE_MAX_SECONDS_PER_KM}
						step="15"
						value={walkingPaceToSliderPosition(walkingPace)}
						on:input={(event) => {
							walkingPace = walkingSliderPositionToPace(Number(event.currentTarget.value));
							onSpeedInput();
						}}
						on:change={onSpeedCommit}
						aria-label={$_('routing_walking_pace')}
					/>
					<div class="flex justify-between text-xs text-gray-500 dark:text-gray-400"><span>20:00 min/km · {$_('routing_slower')}</span><span>4:00 min/km · {$_('routing_faster')}</span></div>
				{:else}
					<input id="street-speed" class="mt-2 w-full accent-cyan-700 dark:accent-cyan-400" type="range" min="5" max="45" step="0.5" bind:value={cyclingSpeed} on:input={onSpeedInput} on:change={onSpeedCommit} aria-label={$_('routing_cycling_speed')} />
					<div class="flex justify-between text-xs text-gray-500 dark:text-gray-400"><span>5 km/h · {$_('routing_slower')}</span><span>45 km/h · {$_('routing_faster')}</span></div>
				{/if}
				<div class="mt-4 space-y-3 border-t border-gray-200 pt-3 dark:border-gray-700">
					<div>
						<div class="flex items-center justify-between gap-2">
							<label for="routing-access-time" class="text-sm font-medium text-gray-700 dark:text-gray-200">{$_('routing_max_access')}</label>
							<output for="routing-access-time" class="shrink-0 text-sm font-semibold tabular-nums text-cyan-800 dark:text-cyan-300">{maxPreTransitMinutes} min</output>
						</div>
						<input id="routing-access-time" type="range" min="1" max="60" step="1" value={maxPreTransitMinutes} on:input={(event) => { maxPreTransitMinutesOverride = Number(event.currentTarget.value); onSpeedInput(); }} on:change={onSpeedCommit} class="mt-1 w-full accent-cyan-700 dark:accent-cyan-400" aria-label={$_('routing_max_access')} />
					</div>
					<div>
						<div class="flex items-center justify-between gap-2">
							<label for="routing-egress-time" class="text-sm font-medium text-gray-700 dark:text-gray-200">{$_('routing_max_egress')}</label>
							<output for="routing-egress-time" class="shrink-0 text-sm font-semibold tabular-nums text-cyan-800 dark:text-cyan-300">{maxPostTransitMinutes} min</output>
						</div>
						<input id="routing-egress-time" type="range" min="1" max="60" step="1" value={maxPostTransitMinutes} on:input={(event) => { maxPostTransitMinutesOverride = Number(event.currentTarget.value); onSpeedInput(); }} on:change={onSpeedCommit} class="mt-1 w-full accent-cyan-700 dark:accent-cyan-400" aria-label={$_('routing_max_egress')} />
					</div>
					<div>
						<div class="flex items-center justify-between gap-2">
							<label for="routing-direct-time" class="text-sm font-medium text-gray-700 dark:text-gray-200">{streetMode === 'BIKE' ? $_('routing_max_cycle') : $_('routing_max_walk')}</label>
							<output for="routing-direct-time" class="shrink-0 text-sm font-semibold tabular-nums text-cyan-800 dark:text-cyan-300">{maxDirectMinutes} min</output>
						</div>
						<input id="routing-direct-time" type="range" min="1" max="60" step="1" bind:value={maxDirectMinutes} on:input={onSpeedInput} on:change={onSpeedCommit} class="mt-1 w-full accent-cyan-700 dark:accent-cyan-400" aria-label={streetMode === 'BIKE' ? $_('routing_max_cycle') : $_('routing_max_walk')} />
					</div>
				</div>
				<p class="mt-3 text-xs text-gray-500 dark:text-gray-400">{$_('routing_limits_help')}</p>
			</div>
		{/if}
	</div>
	<div class="mt-3">
		<button
			type="button"
			on:click={() => (transitModesExpanded = !transitModesExpanded)}
			aria-expanded={transitModesExpanded}
			aria-controls="routing-transit-modes"
			class="flex w-full items-center gap-2 rounded-xl border border-gray-200 bg-transparent px-3 py-2 text-left transition-colors hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-700 dark:border-gray-700 dark:hover:bg-gray-800"
		>
			<span class="material-symbols-outlined shrink-0 text-lg" aria-hidden="true">directions_transit</span>
			<span class="min-w-0 flex-1 text-sm font-medium text-gray-700 dark:text-gray-200">{$_('routing_transport_modes')}</span>
			<span class="shrink-0 text-xs text-gray-500 dark:text-gray-400">{transitModes.length === TRANSIT_MODES.length ? $_('routing_modes_all') : $_('routing_modes_count', { values: { n: transitModes.length } })}</span>
			<span class="material-symbols-outlined text-lg text-gray-500 dark:text-gray-400" aria-hidden="true">{transitModesExpanded ? 'expand_less' : 'expand_more'}</span>
		</button>
		<div id="routing-transit-modes" hidden={!transitModesExpanded}>
			{#if transitModesExpanded}
				<div transition:slide={{ duration: 180 }} class="mt-2 rounded-xl border border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-800/60">
					<div class="mb-2 flex items-center justify-between gap-2">
						<h3 class="text-sm font-semibold text-gray-800 dark:text-gray-100">{$_('routing_transport_modes')}</h3>
						<button type="button" on:click={resetTransitModes} disabled={transitModes.length === TRANSIT_MODES.length} class="rounded px-2 py-1 text-xs font-semibold text-cyan-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-700 disabled:opacity-50 dark:text-cyan-300">{$_('routing_modes_select_all')}</button>
					</div>
					<fieldset class="grid grid-cols-1 gap-2">
						<legend class="sr-only">{$_('routing_transport_modes')}</legend>
						{#each TRANSIT_MODES as mode}
							<label class="flex min-w-0 items-center gap-2 rounded-lg border border-gray-200 bg-white p-2 text-sm text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100">
								<input type="checkbox" class="shrink-0 accent-cyan-700 dark:accent-cyan-400" checked={transitModes.includes(mode)} disabled={transitModes.length === 1 && transitModes.includes(mode)} on:change={() => toggleTransitMode(mode)} />
								<span class="material-symbols-outlined shrink-0 text-lg" aria-hidden="true">{transitModeLabels[mode].icon}</span>
								<span class="min-w-0 break-words">{$_(transitModeLabels[mode].label)}</span>
							</label>
						{/each}
					</fieldset>
					<p class="mt-3 text-xs text-gray-500 dark:text-gray-400">{$_('routing_modes_help')}</p>
				</div>
			{/if}
		</div>
	</div>
	<div class="mt-5 flex flex-col gap-3 pb-8" aria-label={$_('routes')}>
		{#if routingLoading && routes.length === 0}<span class="sr-only" role="status">{$_('routing_finding_routes')}</span>{/if}
		{#if routingError}<p role="alert" class="text-sm text-red-600">{$_('routing_trip_failed')} <span class="block break-words">{routingError}</span></p>{/if}
		{#if !routingLoading && !routingError && originSelection && destinationSelection && routes.length === 0}<p class="text-sm text-gray-500">{$_('routing_no_routes')}</p>{/if}
		{#if originalRouteQuery && (routes.length > 0 || routingLoading)}
			<button type="button" on:click={() => loadConnections('before')} disabled={!previousPageCursor || routes.length === 0 || earlierLoading || laterLoading} aria-busy={earlierLoading} class="connection-button w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-gray-700 shadow-sm transition-colors enabled:hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 dark:enabled:hover:bg-gray-700">
				<span class="hover-content inline-flex items-center gap-2"><span class="material-symbols-outlined text-base" class:animate-spin={earlierLoading} aria-hidden="true">{earlierLoading ? 'progress_activity' : 'keyboard_arrow_up'}</span>{$_('earlier_connections')}</span>
			</button>
			{#if earlierLoading}<span class="sr-only" role="status">{$_('routing_loading_connections')}</span>{/if}
		{/if}
		{#if routingLoading && routes.length === 0}
			<div role="status" aria-label={$_('routing_loading_connections')} class="flex flex-col gap-3">
				{#each Array(3) as _}<JourneySkeleton />{/each}
			</div>
		{/if}
		{#each routes as itinerary, index (itineraryIdentity(itinerary))}
			<div animate:flip={{ duration: 240 }} in:fly={earlierEntryMotion(itinerary)} class="journey-card w-full rounded-xl border bg-white p-3 shadow-sm transition-colors duration-300 ease-out dark:bg-gray-800 {selectedRoute === index ? 'border-cyan-700 ring-1 ring-cyan-700' : 'border-gray-200 dark:border-gray-700'}">
				<div class="hover-content">
					<button type="button" on:click={() => showRoute(index)} aria-pressed={selectedRoute === index} aria-expanded={expandedRoute === index} aria-label={`${$_('routing_journey_details')} ${index + 1}`} class="block w-full text-left">
					<JourneyPreviewTimeline {itinerary} />
				</button>
					{#if expandedRoute === index}
						<div transition:slide={{ duration: 240 }} class="mt-2 flex justify-end border-t border-gray-200 pt-2 dark:border-gray-700">
							<button type="button" on:click={() => openDetails(index)} class="inline-flex items-center gap-1 rounded-lg bg-cyan-700 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-cyan-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-700">
								{$_('routing_show_details')} <span class="material-symbols-outlined text-base" aria-hidden="true">chevron_right</span>
							</button>
						</div>
					{/if}
				</div>
			</div>
		{/each}
		{#if routingLoading && routes.length > 0}
			<div role="status" aria-label={$_('routing_finding_routes')}><JourneySkeleton /></div>
		{/if}
		{#if originalRouteQuery && (routes.length > 0 || routingLoading)}
			{#if laterLoading}
				<div role="status" aria-label={$_('routing_loading_connections')} class="flex flex-col gap-3">
					{#each Array(3) as _}<JourneySkeleton />{/each}
				</div>
			{/if}
			<button type="button" on:click={() => loadConnections('after')} disabled={!nextPageCursor || routingLoading || earlierLoading || laterLoading} aria-busy={laterLoading} class="connection-button w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-gray-700 shadow-sm transition-colors enabled:hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 dark:enabled:hover:bg-gray-700">
				<span class="hover-content inline-flex items-center gap-2">{$_('later_connections')}<span class="material-symbols-outlined text-base" aria-hidden="true">keyboard_arrow_down</span></span>
			</button>
		{/if}
	</div>
	</div>
	{#if detailsIndex !== null && routes[detailsIndex]}
		<TripItineraryDetails bind:scrollTop={detailsScrollTop} bind:expandedStops onInspectFootpaths={(stop) => { debugStop = stop; }} itinerary={routes[detailsIndex]} originName={originSelection ? displayLocationName(originSelection, $_) : origin} destinationName={destinationSelection ? displayLocationName(destinationSelection, $_) : destination} onBack={() => { detailsIndex = null; }} />
	{/if}
	{#if $footpathDebugEnabled && debugStop}<div class="catenary-scroll absolute bottom-3 left-3 right-3 z-40 max-h-[55%] overflow-y-auto"><FootpathDebugPanel stop={debugStop} onClose={() => { debugStop = null; }} /></div>{/if}
</section>


<style>
	.connection-button, .journey-card {
		transition: box-shadow 200ms ease-out, background-color 200ms ease-out;
	}
	.hover-content {
		transition: transform 200ms ease-out;
	}
	.connection-button:enabled:hover, .journey-card:hover {
		box-shadow: 0 6px 16px -4px rgb(0 0 0 / 0.25);
	}
	.connection-button:enabled:hover > .hover-content, .journey-card:hover > .hover-content {
		transform: translateY(-2px);
	}
	@media (prefers-reduced-motion: reduce) {
		.connection-button, .journey-card, .hover-content { transition: none; }
		.connection-button:enabled:hover > .hover-content, .journey-card:hover > .hover-content {
			transform: none;
		}
	}
</style>
