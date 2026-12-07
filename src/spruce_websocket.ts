import { writable } from 'svelte/store';
import { TrajectorySnapshotCache } from './trajectory_lifecycle';
import type {
	BulkFetchResponseV2,
	ClientTrajectorySubscriptionParams,
	SpruceClientMessage,
	SubscribeMapV2Params,
	TrajectoryDataByChateau
} from '$lib/types/backend/spruce';
import {
	extractSpruceMapPayload,
	isSpruceServerMessage
} from '$lib/types/backend/spruce';
import { isRecord } from '$lib/types/backend/common';
import type { WebSocketStatus } from '$lib/types/backend/common';

export const spruce_status = writable<WebSocketStatus>('disconnected');
export const spruce_error = writable<string | null>(null);
export const spruce_map_data = writable<BulkFetchResponseV2 | null>(null);
export const spruce_trajectory_data = writable<TrajectoryDataByChateau>({});

const trajectoryCache = new TrajectorySnapshotCache((data) => spruce_trajectory_data.set(data));
let trajectoryGeneration = 0;
let trajectorySubscriptionKey: string | null = null;

export function pruneTrajectories(now = Date.now()): void {
	trajectoryCache.prune(now);
}

let socket: WebSocket | null = null;
let heartbeatInterval: ReturnType<typeof setInterval> | null = null;

// Active state for resubscription on connection loss
let activeMapParams: SubscribeMapV2Params | null = null;
let activeTrajectoryParams: ClientTrajectorySubscriptionParams | null = null;

function send(message: SpruceClientMessage): void {
	if (socket?.readyState === WebSocket.OPEN) {
		socket.send(JSON.stringify(message));
	}
}

function ensureConnection() {
	if (
		socket &&
		(socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
	) {
		return;
	}

	spruce_status.set('connecting');
	const url = 'wss://spruce.catenarymaps.org/ws/';
	console.log(`Connecting to Spruce WS: ${url}`);

	const connection = new WebSocket(url);
	socket = connection;

	connection.onopen = () => {
		if (socket !== connection) return;
		console.log('Spruce WS Connected');
		spruce_status.set('connected');
		spruce_error.set(null);

		// No application-level ping: this endpoint only accepts live map/trajectory updates.

		// Resubscribe Map if active
		if (activeMapParams) {
			const msg: SpruceClientMessage = {
				type: 'subscribe_map_v2',
				...activeMapParams
			};
			console.log('Resending subscribe_map to Spruce:', msg);
			send(msg);
		}

		// Resubscribe Trajectories if active
		if (activeTrajectoryParams) {
			const msg: SpruceClientMessage = {
				type: 'subscribe_trajectories',
				...activeTrajectoryParams
			};
			console.log('Resending subscribe_trajectories to Spruce:', msg);
			send(msg);
		}
	};

	connection.onmessage = (event: MessageEvent<unknown>) => {
		if (socket !== connection) return;
		try {
			if (typeof event.data !== 'string') {
				console.warn('Ignoring non-text Spruce WS message');
				return;
			}

			const parsed: unknown = JSON.parse(event.data);

			if (isRecord(parsed) && parsed.type === 'map_update') {
				const payload = extractSpruceMapPayload(parsed);
				if (payload) spruce_map_data.set(payload);
				return;
			}

			if (!isSpruceServerMessage(parsed)) {
				console.warn('Ignoring invalid Spruce WS message', parsed);
				return;
			}

			if (parsed.type === 'buffer') {
				if (!activeTrajectoryParams || parsed.client_reference !== activeTrajectoryParams.client_reference) return;
				for (const item of parsed.content) {
					const traj = item.content;
					if (traj.route_id === '') traj.route_id = null;
					if (traj.start_time === '') traj.start_time = null;
					if (traj.start_date === '') traj.start_date = null;

					if (!traj.start_time && traj.stops.length > 0 && traj.stops[0].departure) {
						try {
							const date = new Date(traj.stops[0].departure);
							if (!Number.isNaN(date.getTime())) {
								const hh = String(date.getUTCHours()).padStart(2, '0');
								const mm = String(date.getUTCMinutes()).padStart(2, '0');
								const ss = String(date.getUTCSeconds()).padStart(2, '0');
								traj.start_time = `${hh}:${mm}:${ss}`;

								const yyyy = date.getUTCFullYear();
								const month = String(date.getUTCMonth() + 1).padStart(2, '0');
								const day = String(date.getUTCDate()).padStart(2, '0');
								traj.start_date = `${yyyy}${month}${day}`;
							}
						} catch (error) {
							console.error('Error parsing departure in spruce_websocket', error);
						}
					}
				}

				trajectoryCache.accept(parsed);
			} else if (parsed.type === 'pong') {
				console.log('Spruce WS received pong');
			} else if (parsed.type === 'error') {
				spruce_error.set(parsed.message);
				console.error('Spruce WS Error message:', parsed.message);
			}
		} catch (error) {
			console.error('Error parsing Spruce WS message', error);
		}
	};

	connection.onclose = (event) => {
		if (socket !== connection) return;
		console.log('Spruce WS Closed', event.code, event.reason);
		spruce_status.set('disconnected');
		socket = null;
		// No pending chunk or snapshot from a disconnected transport may survive reconnect.
		trajectoryCache.begin(activeTrajectoryParams?.client_reference ?? null);

		if (heartbeatInterval) {
			clearInterval(heartbeatInterval);
			heartbeatInterval = null;
		}

		// Auto-reconnect after a delay
		setTimeout(() => {
			console.log('Attempting to reconnect Spruce WS...');
			ensureConnection();
		}, 3000);
	};

	connection.onerror = (error) => {
		if (socket !== connection) return;
		console.error('Spruce WebSocket error', error);
		spruce_status.set('error');
	};
}

export function initSpruceWebSocket() {
	ensureConnection();
}

type UpdateMapInput = SubscribeMapV2Params | { params: SubscribeMapV2Params };

export function updateMap(input: UpdateMapInput) {
	// Defensively unwrap if passed as { params } instead of raw params.
	const params = 'params' in input ? input.params : input;

	activeMapParams = params;
	ensureConnection();
	send({ type: 'subscribe_map_v2', ...params });
}

export function subscribeTrajectories(params: ClientTrajectorySubscriptionParams) {
	// Keepalive refreshes must not invalidate an otherwise unchanged subscription.
	const key = JSON.stringify([params.bbox, params.zoom, params.modes, params.precision ?? null, params.client_reference]);
	if (key !== trajectorySubscriptionKey || !activeTrajectoryParams) {
		const previous = activeTrajectoryParams;
		trajectorySubscriptionKey = key;
		activeTrajectoryParams = {
			...params,
			client_reference: `${params.client_reference}_${++trajectoryGeneration}`
		};
		// Rotate the generation immediately, but keep rendering previously published
		// trajectories until each chateau's replacement arrives. If a mode was disabled,
		// remove its old trajectories immediately instead of retaining them.
		trajectoryCache.begin(
			activeTrajectoryParams.client_reference,
			previous
				? {
						allowedModes: previous.modes.some((mode) => !params.modes.includes(mode))
							? params.modes
							: undefined
					}
				: undefined
		);
	}
	ensureConnection();
	send({ type: 'subscribe_trajectories', ...activeTrajectoryParams });
}

export function unsubscribeTrajectories() {
	const wasSubscribed = activeTrajectoryParams !== null;
	activeTrajectoryParams = null;
	trajectorySubscriptionKey = null;
	trajectoryCache.begin(null);
	// Teardown must not open a new connection or wait for the server's empty buffers.
	if (wasSubscribed) send({ type: 'unsubscribe_trajectories' });
}
