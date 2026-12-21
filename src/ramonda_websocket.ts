import { writable } from 'svelte/store';
import type {
    GtfsRtRefreshData, QueryTripInformationParams, RamondaClientMessage,
    TripIntroductionInformation, TripIdentity, VehicleIdentity, TrackedVehicle
} from '$lib/types/backend/ramonda';
import { isRamondaServerMessage } from '$lib/types/backend/ramonda';
import type { WebSocketStatus } from '$lib/types/backend/common';

export const ramonda_status = writable<WebSocketStatus>('disconnected');
export const ramonda_trip_data = writable<TripIntroductionInformation | null>(null);
export const ramonda_update_data = writable<GtfsRtRefreshData | null>(null);
export const ramonda_trip_vehicle = writable<TrackedVehicle | null>(null);
export const ramonda_followed_vehicle = writable<TrackedVehicle | null>(null);
export const ramonda_error = writable<string | null>(null);

let socket: WebSocket | null = null;
let reconnect: ReturnType<typeof setTimeout> | null = null;
let heartbeat: ReturnType<typeof setInterval> | null = null;
let activeTrip: TripIdentity | null = null;
let vehicleHint: string | null = null;
let activeVehicle: (VehicleIdentity & { chateau: string }) | null = null;
let initialReceived = false;
let pendingUpdate: GtfsRtRefreshData | null = null;

function send(message: RamondaClientMessage) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

export function sameTrip(a: TripIdentity | null, b: TripIdentity): boolean {
    return !!a && a.chateau === b.chateau && a.trip_id === b.trip_id &&
        (a.start_date ?? null) === (b.start_date ?? null) &&
        (a.start_time ?? null) === (b.start_time ?? null) &&
        (a.route_id ?? null) === (b.route_id ?? null);
}

function sendTrip() {
    if (activeTrip) send({ type: 'subscribe_trip', ...activeTrip,
        include_vehicle_positions: true, vehicle_id: vehicleHint });
}
function ensureConnection() {
    if (typeof WebSocket === 'undefined' || (!activeTrip && !activeVehicle)) return;
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
    if (reconnect) { clearTimeout(reconnect); reconnect = null; }
    ramonda_status.set('connecting');
    const connection = new WebSocket('wss://ramonda.catenarymaps.org/ws/');
    socket = connection;
    connection.onopen = () => {
        if (socket !== connection) return;
        ramonda_status.set('connected');
        ramonda_error.set(null);
        initialReceived = false;
        pendingUpdate = null;
        sendTrip();
        if (activeVehicle) send({ type: 'subscribe_vehicle', ...activeVehicle });
        heartbeat = setInterval(() => send({ type: 'ping' }), 10000);
    };
    connection.onmessage = (event) => {
        if (socket !== connection || typeof event.data !== 'string') return;
        try {
            const message: unknown = JSON.parse(event.data);
            if (!isRamondaServerMessage(message)) return;
            if (message.type === 'initial_trip' && sameTrip(activeTrip, message.subscription)) {
                initialReceived = true;
                ramonda_trip_data.set(message.data);
                ramonda_update_data.set(pendingUpdate);
                pendingUpdate = null;
            } else if (message.type === 'update_trip' && sameTrip(activeTrip, message.subscription)) {
                if (!initialReceived) pendingUpdate = message.data;
                else ramonda_update_data.set(message.data);
            } else if (message.type === 'initial_vehicle' || message.type === 'update_vehicle' || message.type === 'vehicle_trip_changed') {
                if ('Trip' in message.query && sameTrip(activeTrip, { chateau: message.chateau, ...message.query.Trip.params })) {
                    ramonda_trip_vehicle.set(message.vehicles[0] ?? null);
                } else if ('Vehicle' in message.query && activeVehicle?.chateau === message.chateau &&
                    activeVehicle.vehicle_id === message.query.Vehicle.vehicle_id &&
                    activeVehicle.gtfs_rt_id === message.query.Vehicle.gtfs_rt_id) {
                    ramonda_followed_vehicle.set(message.vehicles[0] ?? null);
                }
            } else if (message.type === 'error' && (!message.subscription || sameTrip(activeTrip, message.subscription))) {
                ramonda_error.set(message.message);
            }
        } catch (error) { console.error('Invalid Ramonda message', error); }
    };
    connection.onclose = () => {
        if (socket !== connection) return;
        socket = null;
        if (heartbeat) clearInterval(heartbeat);
        heartbeat = null;
        ramonda_status.set('disconnected');
        if (activeTrip || activeVehicle) reconnect = setTimeout(ensureConnection, 3000);
    };
    connection.onerror = () => {
        if (socket === connection) ramonda_status.set('error');
    };
}

function closeWhenIdle() {
    if (activeTrip || activeVehicle) return;
    if (reconnect) clearTimeout(reconnect);
    reconnect = null;
    if (heartbeat) clearInterval(heartbeat);
    heartbeat = null;
    const previous = socket;
    socket = null;
    previous?.close();
    ramonda_status.set('disconnected');
}

function nullIfEmpty(value: string | null | undefined): string | null | undefined {
	return value === '' ? null : value;
}

function sanitiseParams(params: QueryTripInformationParams): QueryTripInformationParams {
	const sanitised: QueryTripInformationParams = {
		trip_id: params.trip_id,
		start_time: nullIfEmpty(params.start_time),
		start_date: nullIfEmpty(params.start_date),
		route_id: nullIfEmpty(params.route_id)
	};

	if (sanitised.start_time?.includes('T')) {
		try {
			const date = new Date(sanitised.start_time);
			if (!Number.isNaN(date.getTime())) {
				const hh = String(date.getUTCHours()).padStart(2, '0');
				const mm = String(date.getUTCMinutes()).padStart(2, '0');
				const ss = String(date.getUTCSeconds()).padStart(2, '0');
				sanitised.start_time = `${hh}:${mm}:${ss}`;

				if (!sanitised.start_date) {
					const yyyy = date.getUTCFullYear();
					const month = String(date.getUTCMonth() + 1).padStart(2, '0');
					const day = String(date.getUTCDate()).padStart(2, '0');
					sanitised.start_date = `${yyyy}${month}${day}`;
				}
			}
		} catch (error) {
			console.error('Error formatting start_time/start_date in ramonda_websocket', error);
		}
	}

	return sanitised;
}


export function connectRamondaWebSocket(chateau: string, params: QueryTripInformationParams, hint: string | null = null) {
    const next = { chateau, ...sanitiseParams(params) };
    if (sameTrip(activeTrip, next) && vehicleHint === hint) return;
    if (activeTrip) send({ type: 'unsubscribe_trip', ...activeTrip });
    activeTrip = next;
    vehicleHint = hint;
    initialReceived = false;
    pendingUpdate = null;
    ramonda_trip_data.set(null);
    ramonda_update_data.set(null);
    ramonda_trip_vehicle.set(null);
    ramonda_error.set(null);
    ensureConnection();
    sendTrip();
}
export function initRamondaWebSocket() { ensureConnection(); }
export function disconnectRamondaWebSocket() {
    if (activeTrip) send({ type: 'unsubscribe_trip', ...activeTrip });
    activeTrip = null;
    initialReceived = false;
    pendingUpdate = null;
    ramonda_trip_data.set(null);
    ramonda_update_data.set(null);
    ramonda_trip_vehicle.set(null);
    closeWhenIdle();
}
export function connectVehicleTracking(chateau: string, identity: VehicleIdentity) {
    if (activeVehicle) send({ type: 'unsubscribe_vehicle', ...activeVehicle });
    activeVehicle = { chateau, ...identity };
    ramonda_followed_vehicle.set(null);
    ensureConnection();
    send({ type: 'subscribe_vehicle', ...activeVehicle });
}
export function disconnectVehicleTracking() {
    if (activeVehicle) send({ type: 'unsubscribe_vehicle', ...activeVehicle });
    activeVehicle = null;
    ramonda_followed_vehicle.set(null);
    closeWhenIdle();
}
