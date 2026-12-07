import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTrajectoryTimes, TrajectorySnapshotCache } from './trajectory_lifecycle';
import type { AspenisedTrajectory, SpruceServerMessage, TrajectoryDataByChateau, TrajectoryWrapper } from '$lib/types/backend/spruce';

const now = Date.parse('2026-12-07T16:00:00Z');
const ref = 'trajectories_layer_1';
function trip(id: string, departure = now - 60_000, arrival = now + 60_000): TrajectoryWrapper {
	return {
		source: 'trajectory', timestamp: now, client_reference: ref,
		content: {
			unique_trip_id: id,
			stops: [{ departure: new Date(departure).toISOString() }, { arrival: new Date(arrival).toISOString() }],
			segments: [{ coordinates: [[0, 0], [1, 1]] }]
		} as AspenisedTrajectory
	};
}
function buffer(content: TrajectoryWrapper[], overrides: Partial<Extract<SpruceServerMessage, { type: 'buffer' }>> = {}): Extract<SpruceServerMessage, { type: 'buffer' }> {
	return { type: 'buffer', timestamp: now, client_reference: ref, chateau: 'switzerland', chunk_index: 0, total_chunks: 1, content, ...overrides };
}

describe('trajectory snapshot lifecycle', () => {
	let data: TrajectoryDataByChateau;
	let cache: TrajectorySnapshotCache;
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(now);
		cache = new TrajectorySnapshotCache((next) => { data = next; });
		cache.begin(ref);
	});
	afterEach(() => { cache.begin(null); vi.useRealTimers(); });

	it('drops expired incoming trips but preserves future and grace-period trips', () => {
		const future = trip('future', now + 60_000, now + 120_000);
		const grace = trip('grace', now - 60_000, now - 30_000);
		cache.accept(buffer([trip('expired', now - 120_000, now - 30_001), future, grace]));
		expect(data.switzerland.content).toEqual([future, grace]);
		cache.prune(now + 1);
		expect(data.switzerland.content).toEqual([future]);
		cache.prune(now + 150_001);
		expect(data).toEqual({});
	});
	it('transfers a completed single chunk without copying and ignores duplicate snapshots', () => {
		const content = [trip('a')];
		cache.accept(buffer(content));
		expect(data.switzerland.content).toBe(content);
		cache.accept(buffer([trip('duplicate')]));
		expect(data.switzerland.content).toBe(content);
		expect(vi.getTimerCount()).toBe(0);
	});
	it('settles incomplete chunks, accepts missing chunks and deduplicates indices', () => {
		cache.accept(buffer([trip('b')], { chunk_index: 1, total_chunks: 2 }));
		vi.advanceTimersByTime(250);
		expect(data.switzerland.content.map(x => x.content.unique_trip_id)).toEqual(['b']);
		cache.accept(buffer([trip('duplicate')], { chunk_index: 1, total_chunks: 2 }));
		cache.accept(buffer([trip('a')], { chunk_index: 0, total_chunks: 2 }));
		expect(data.switzerland.content.map(x => x.content.unique_trip_id)).toEqual(['a', 'b']);
		expect(vi.getTimerCount()).toBe(0);
	});
	it('abandons missing chunks after the deadline and releases timers', () => {
		cache.accept(buffer([trip('a')], { total_chunks: 2 }));
		vi.advanceTimersByTime(10_000);
		expect(vi.getTimerCount()).toBe(0);
		cache.accept(buffer([trip('b')], { chunk_index: 1, total_chunks: 2 }));
		expect(data.switzerland.content).toHaveLength(1);
	});
	it('prunes expired geometry even from incomplete snapshots before later publication', () => {
		cache.accept(buffer([trip('a', now - 60_000, now - 29_000)], { total_chunks: 2 }));
		vi.advanceTimersByTime(1_001);
		cache.prune();
		expect(data).toEqual({});
		cache.accept(buffer([trip('b')], { chunk_index: 1, total_chunks: 2 }));
		expect(data.switzerland.content.map(x => x.content.unique_trip_id)).toEqual(['b']);
	});
	it('deletes empty chateaus and rejects older snapshots and equal-timestamp resurrection', () => {
		cache.accept(buffer([trip('a')]));
		cache.accept(buffer([], { total_chunks: 0, timestamp: now + 1 }));
		expect(data).toEqual({});
		cache.accept(buffer([trip('stale')]));
		cache.accept(buffer([trip('same timestamp')], { timestamp: now + 1 }));
		expect(data).toEqual({});
	});
	it('clears snapshots and pending timers on subscription replacement and teardown', () => {
		cache.accept(buffer([trip('a')]));
		cache.accept(buffer([trip('b')], { chateau: 'other', total_chunks: 2 }));
		cache.begin('new');
		expect(data).toEqual({});
		expect(vi.getTimerCount()).toBe(0);
		cache.accept(buffer([trip('old')], { timestamp: now + 1 }));
		expect(data).toEqual({});
		cache.accept(buffer([trip('new')], { client_reference: 'new' }));
		expect(data.switzerland.content).toHaveLength(1);
		cache.begin(null);
		cache.accept(buffer([trip('late')], { client_reference: 'new', timestamp: now + 2 }));
		expect(data).toEqual({});
	});
	it('reads time bounds without touching geometry', () => {
		const t = trip('a').content;
		Object.defineProperty(t, 'segments', { get() { throw new Error('geometry accessed'); } });
		expect(getTrajectoryTimes(t)).toEqual({ departure: now - 60_000, arrival: now + 60_000 });
	});
});
