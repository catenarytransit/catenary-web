import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTrajectoryTimes, TRAJECTORY_HANDOFF_MS, TrajectorySnapshotCache } from './trajectory_lifecycle';
import type { AspenisedTrajectory, SpruceServerMessage, TrajectoryDataByChateau, TrajectoryWrapper } from '$lib/types/backend/spruce';

const now = Date.parse('2026-12-07T16:00:00Z');
const ref = 'trajectories_layer_1';
function trip(id: string, departure = now - 60_000, arrival = now + 60_000): TrajectoryWrapper {
	return {
		source: 'trajectory', timestamp: now, client_reference: ref,
		content: {
			unique_trip_id: id,
			mode: 'rail',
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
	it('retains each published chateau on viewport change until its own replacement', () => {
		const a = [trip('a')];
		const b = [trip('b')];
		cache.accept(buffer(a));
		cache.accept(buffer(b, { chateau: 'other' }));
		const before = data;
		cache.begin('new', {});
		expect(data).toBe(before);
		cache.accept(buffer([trip('old-generation')], { timestamp: now + 1 }));
		expect(data).toBe(before);
		// Equal timestamps from different generations must still be accepted.
		const replacement = [trip('replacement')];
		cache.accept(buffer(replacement, { client_reference: 'new' }));
		expect(data.switzerland.content).toBe(replacement);
		expect(data.other.content).toBe(b);
		cache.accept(buffer([], { client_reference: 'new', chateau: 'other', total_chunks: 0 }));
		expect(Object.keys(data)).toEqual(['switzerland']);
	});
	it('keeps the previous snapshot through chunk settling and swaps only when complete', () => {
		const original = [trip('a'), trip('b')];
		cache.accept(buffer(original));
		cache.begin('new', {});
		cache.accept(buffer([trip('b')], { client_reference: 'new', total_chunks: 2, chunk_index: 1 }));
		vi.advanceTimersByTime(250);
		expect(data.switzerland.content).toBe(original);
		cache.accept(buffer([trip('a')], { client_reference: 'new', total_chunks: 2, chunk_index: 0 }));
		expect(data.switzerland.content.map(x => x.content.unique_trip_id)).toEqual(['a', 'b']);
		expect(data.switzerland.content).not.toBe(original);
		expect(vi.getTimerCount()).toBe(0);
	});
	it('uses the existing deadline fallback if a replacement snapshot stays incomplete', () => {
		cache.accept(buffer([trip('old')]));
		cache.begin('new', {});
		cache.accept(buffer([trip('partial')], { client_reference: 'new', total_chunks: 2 }));
		vi.advanceTimersByTime(10_000);
		expect(data.switzerland.content.map(x => x.content.unique_trip_id)).toEqual(['partial']);
		expect(vi.getTimerCount()).toBe(0);
	});
	it('bounds retained snapshots across rapid viewport changes and preserves fresh chateaus', () => {
		cache.accept(buffer([trip('old')]));
		cache.accept(buffer([trip('other')], { chateau: 'other' }));
		cache.begin('new', {});
		vi.advanceTimersByTime(TRAJECTORY_HANDOFF_MS - 1);
		cache.begin('newer', {});
		cache.accept(buffer([trip('fresh')], { client_reference: 'newer', chateau: 'other' }));
		cache.prune();
		expect(data.switzerland.content).toHaveLength(1);
		vi.advanceTimersByTime(1);
		cache.prune();
		expect(Object.keys(data)).toEqual(['other']);
		expect(data.other.content[0].content.unique_trip_id).toBe('fresh');
	});
	it('uses fresh partial chunks at handoff expiry instead of publishing an empty chateau', () => {
		cache.accept(buffer([trip('old')]));
		cache.begin('new', {});
		vi.advanceTimersByTime(TRAJECTORY_HANDOFF_MS - 100);
		cache.accept(buffer([trip('partial')], { client_reference: 'new', total_chunks: 2 }));
		vi.advanceTimersByTime(100);
		cache.prune();
		expect(data.switzerland.content.map(x => x.content.unique_trip_id)).toEqual(['partial']);
		cache.accept(buffer([trip('rest')], { client_reference: 'new', total_chunks: 2, chunk_index: 1 }));
		expect(data.switzerland.content.map(x => x.content.unique_trip_id)).toEqual(['partial', 'rest']);
	});
	it('prunes expired trips and disabled modes during a handoff', () => {
		const bus = trip('bus');
		bus.content.mode = 'bus';
		const expiring = trip('expiring', now - 60_000, now - 29_000);
		cache.accept(buffer([bus, trip('rail'), expiring]));
		cache.begin('new', { allowedModes: ['rail'] });
		expect(data.switzerland.content.map(x => x.content.unique_trip_id)).toEqual(['rail', 'expiring']);
		vi.advanceTimersByTime(1_001);
		cache.prune();
		expect(data.switzerland.content.map(x => x.content.unique_trip_id)).toEqual(['rail']);
		cache.begin(null);
		expect(data).toEqual({});
	});
	it('discards old pending chunks and timers without clearing published trajectories', () => {
		cache.accept(buffer([trip('published')]));
		cache.accept(buffer([trip('pending')], { total_chunks: 2, chateau: 'other' }));
		cache.begin('new', {});
		expect(vi.getTimerCount()).toBe(0);
		cache.accept(buffer([trip('late')], { chateau: 'other', chunk_index: 1, total_chunks: 2 }));
		expect(Object.keys(data)).toEqual(['switzerland']);
		cache.begin(null);
		expect(data).toEqual({});
		expect(vi.getTimerCount()).toBe(0);
	});
	it('clears snapshots and pending timers on hard reset and teardown', () => {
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
