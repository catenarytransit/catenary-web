import type {
	AspenisedTrajectory,
	SpruceServerMessage,
	TrajectoryDataByChateau,
	TrajectoryWrapper
} from '$lib/types/backend/spruce';

export const TRAJECTORY_GRACE_MS = 30_000;
export const TRAJECTORY_PRUNE_INTERVAL_MS = 5_000;
export const TRAJECTORY_HANDOFF_MS = 15_000;
const CHUNK_SETTLE_MS = 250;
const CHUNK_DEADLINE_MS = 10_000;

type TripTimes = { departure: number; arrival: number };
type BufferMessage = Extract<SpruceServerMessage, { type: 'buffer' }>;
const tripTimes = new WeakMap<
	AspenisedTrajectory,
	{ stops: AspenisedTrajectory['stops']; value: TripTimes | null }
>();

// Parse timestamps once per received trajectory; never prepare geometry merely to check expiry.
export function getTrajectoryTimes(traj: AspenisedTrajectory): TripTimes | null {
	const cached = tripTimes.get(traj);
	if (cached && cached.stops === traj.stops) return cached.value;
	const departure = Date.parse(traj.stops[0]?.departure);
	const arrival = Date.parse(traj.stops[traj.stops.length - 1]?.arrival);
	const value =
		Number.isFinite(departure) && Number.isFinite(arrival) && arrival > departure
			? { departure, arrival }
			: null;
	tripTimes.set(traj, { stops: traj.stops, value });
	return value;
}

// Copy only when there is something to remove. Future trips are deliberately retained.
function retainUnexpired(content: TrajectoryWrapper[], now: number): TrajectoryWrapper[] {
	let retained: TrajectoryWrapper[] | undefined;
	for (let i = 0; i < content.length; i++) {
		const wrapper = content[i];
		const traj = wrapper.content;
		const times = getTrajectoryTimes(traj);
		if (!times || !traj.segments.length || now > times.arrival + TRAJECTORY_GRACE_MS) {
			retained ??= content.slice(0, i);
		} else {
			retained?.push(wrapper);
		}
	}
	return retained ?? content;
}

type PendingSnapshot = {
	timestamp: number;
	total: number;
	chunks: Map<number, TrajectoryWrapper[]>;
	settle?: ReturnType<typeof setTimeout>;
	deadline?: ReturnType<typeof setTimeout>;
};

// The published record is shared with the Svelte store, not a second independent cache.
// Completed snapshots own their array; only incomplete snapshots retain chunk references.
export class TrajectorySnapshotCache {
	private reference: string | null = null;
	private data: TrajectoryDataByChateau = {};
	private latest = new Map<string, number>();
	private pending = new Map<string, PendingSnapshot>();
	// Only published snapshots survive a viewport change. Repeated moves cannot extend their lifetime.
	private staleUntil = new Map<string, number>();

	constructor(private readonly publish: (data: TrajectoryDataByChateau) => void) {}

	begin(reference: string | null, handoff?: { allowedModes?: readonly string[] }): void {
		const previousReference = this.reference;
		this.reference = reference;
		for (const chateau of this.pending.keys()) this.discard(chateau);
		this.latest.clear();

		// Teardown, first subscription and transport resets remain hard invalidations.
		if (reference === null || previousReference === null || !handoff) {
			this.staleUntil.clear();
			this.data = {};
			this.publish(this.data);
			return;
		}

		// Do not publish an empty collection just because the viewport changed.
		// Keep one snapshot per chateau until its new generation is ready, or until expiry.
		const now = Date.now();
		const allowedModes = handoff.allowedModes && new Set(handoff.allowedModes);
		let next: TrajectoryDataByChateau | undefined;
		for (const [chateau, snapshot] of Object.entries(this.data)) {
			const deadline = this.staleUntil.get(chateau) ?? now + TRAJECTORY_HANDOFF_MS;
			const content = deadline <= now
				? []
				: allowedModes
					? snapshot.content.filter((wrapper) => allowedModes.has(wrapper.content.mode))
					: snapshot.content;
			if (content.length) this.staleUntil.set(chateau, deadline);
			else this.staleUntil.delete(chateau);
			if (content.length === snapshot.content.length) continue;
			next ??= { ...this.data };
			if (content.length) next[chateau] = { timestamp: snapshot.timestamp, content };
			else delete next[chateau];
		}
		if (next) {
			this.data = next;
			this.publish(next);
		}
	}

	private discard(chateau: string): void {
		const pending = this.pending.get(chateau);
		if (!pending) return;
		clearTimeout(pending.settle);
		clearTimeout(pending.deadline);
		this.pending.delete(chateau);
	}

	private replace(chateau: string, timestamp: number, content: TrajectoryWrapper[]): void {
		this.staleUntil.delete(chateau);
		if (content.length === 0 && !Object.prototype.hasOwnProperty.call(this.data, chateau)) return;
		const next = { ...this.data };
		if (content.length) next[chateau] = { timestamp, content };
		else delete next[chateau];
		this.data = next;
		this.publish(next);
	}

	private publishPending(chateau: string, pending: PendingSnapshot, finished: boolean): void {
		if (this.pending.get(chateau) !== pending) return;
		// During a handoff, a partial snapshot must not replace still-visible trips.
		// Complete snapshots and the existing chunk deadline remain authoritative.
		const staleDeadline = this.staleUntil.get(chateau);
		if (!finished && staleDeadline !== undefined && Date.now() < staleDeadline) return;
		// For a single chunk, transfer the array directly. For multiple chunks, flatten once.
		const chunks = [...pending.chunks.entries()].sort(([a], [b]) => a - b);
		const content = chunks.length === 1 ? chunks[0][1] : chunks.flatMap(([, chunk]) => chunk);
		if (finished) this.discard(chateau);
		this.replace(chateau, pending.timestamp, retainUnexpired(content, Date.now()));
	}

	accept(message: BufferMessage): void {
		if (this.reference === null || message.client_reference !== this.reference) return;
		const { chateau, timestamp, chunk_index: index, total_chunks: total } = message;
		if (
			!Number.isFinite(timestamp) ||
			!Number.isInteger(total) ||
			!Number.isInteger(index) ||
			total < 0 ||
			index < 0 ||
			(total === 0 ? index !== 0 || message.content.length !== 0 : index >= total)
		) return;

		const latest = this.latest.get(chateau);
		if (latest !== undefined && timestamp < latest) return;

		// Explicit empty buffers are tombstones, including after the last trip was evicted.
		if (total === 0) {
			this.discard(chateau);
			this.latest.set(chateau, timestamp);
			this.replace(chateau, timestamp, []);
			return;
		}

		let pending = this.pending.get(chateau);
		if (timestamp === latest && !pending) return; // completed or abandoned snapshot
		if (!pending || pending.timestamp !== timestamp) {
			this.discard(chateau);
			pending = { timestamp, total, chunks: new Map() };
			this.latest.set(chateau, timestamp);
			this.pending.set(chateau, pending);
			const snapshot = pending;
			pending.deadline = setTimeout(
				() => this.publishPending(chateau, snapshot, true),
				CHUNK_DEADLINE_MS
			);
		}
		if (pending.total !== total || pending.chunks.has(index)) return;
		pending.chunks.set(index, retainUnexpired(message.content, Date.now()));

		if (pending.chunks.size === total) {
			this.publishPending(chateau, pending, true);
		} else {
			// Preserve the existing settle fallback, but bound the lifetime of incomplete chunks.
			// A late missing chunk can still complete the snapshot before the deadline.
			clearTimeout(pending.settle);
			const snapshot = pending;
			pending.settle = setTimeout(
				() => this.publishPending(chateau, snapshot, false),
				CHUNK_SETTLE_MS
			);
		}
	}

	prune(now = Date.now()): void {
		// If the handoff expires while fresh chunks are available, show those rather
		// than clearing the chateau and waiting for the remaining chunks.
		for (const [chateau, deadline] of this.staleUntil) {
			const pending = this.pending.get(chateau);
			if (now >= deadline && pending && pending.chunks.size) {
				this.staleUntil.delete(chateau);
				this.publishPending(chateau, pending, false);
			}
		}

		let next: TrajectoryDataByChateau | undefined;
		for (const [chateau, snapshot] of Object.entries(this.data)) {
			const deadline = this.staleUntil.get(chateau);
			const content = deadline !== undefined && now >= deadline
				? []
				: retainUnexpired(snapshot.content, now);
			if (content === snapshot.content) continue;
			next ??= { ...this.data };
			if (content.length) next[chateau] = { timestamp: snapshot.timestamp, content };
			else {
				delete next[chateau];
				this.staleUntil.delete(chateau);
			}
		}
		// Partial snapshots may also own geometry after a settle publication.
		for (const pending of this.pending.values()) {
			for (const [index, content] of pending.chunks) {
				const retained = retainUnexpired(content, now);
				if (retained !== content) pending.chunks.set(index, retained);
			}
		}
		if (next) {
			this.data = next;
			this.publish(next);
		}
	}
}
