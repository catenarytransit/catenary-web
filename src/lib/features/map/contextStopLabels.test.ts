import { describe, expect, it } from 'vitest';
import { connectionScore, contextLabelZooms, rankContextStopLabels } from './contextStopLabels';

const connection = (route_id: string, route_type: number, chateau_id = 'local') => ({
	route_id,
	chateau_id,
	route: { route_type }
});
const stops = (count: number, step = 0.025) =>
	Array.from({ length: count }, (_, index) => ({
		longitude: index * step,
		latitude: 0,
		connections: [] as ReturnType<typeof connection>[]
	}));

describe('context stop label ranking', () => {
	it('weights rail and tram connections and counts each connecting route once', () => {
		expect(
			connectionScore(
				[
					connection('rail', 2),
					connection('rail', 2),
					connection('tram', 0),
					connection('metro', 1),
					connection('bus', 3),
					connection('bus', 3, 'other'),
					connection('selected', 2)
				],
				{ chateau_id: 'local', route_id: 'selected' }
			)
		).toBe(12);
	});

	it('keeps both termini eligible at the mode minimum, even without connections', () => {
		for (const type of [3, 200, 0, 1, 2]) {
			const ranked = rankContextStopLabels(stops(20), type);
			const { min, full } = contextLabelZooms(type);
			expect(ranked[0]).toMatchObject({
				context_label_terminal: true,
				context_label_min_zoom: min
			});
			expect(ranked.at(-1)).toMatchObject({
				context_label_terminal: true,
				context_label_min_zoom: min
			});
			expect(ranked.every((stop) => stop.context_label_min_zoom <= full)).toBe(true);
			expect(ranked.filter((stop) => stop.context_label_terminal)).toHaveLength(2);
		}
	});

	it('allows coach labels at zoom 7 without lowering the local bus threshold', () => {
		const route = stops(10, 0.4);
		route[3].connections = [connection('rail', 2)];
		for (const type of [200, 201, 209]) {
			const ranked = rankContextStopLabels(route, type);
			expect(ranked[0].context_label_min_zoom).toBe(7);
			expect(ranked[3].context_label_min_zoom).toBe(7);
			expect(ranked.at(-1)?.context_label_min_zoom).toBe(7);
			expect(ranked.filter((stop) => stop.context_label_min_zoom <= 7).length).toBeLessThan(
				route.length
			);
		}
		expect(rankContextStopLabels(route, 3).every((stop) => stop.context_label_min_zoom >= 10)).toBe(
			true
		);
	});

	it('prefers a rail interchange over nearby stops with weaker connections', () => {
		const route = stops(20);
		route[5].connections = [connection('bus', 3), connection('bus2', 3)];
		route[6].connections = [connection('train', 2)];
		const ranked = rankContextStopLabels(route, 3);
		expect(ranked[6].context_label_min_zoom).toBe(10);
		expect(ranked[5].context_label_min_zoom).toBeGreaterThan(10);
	});

	it('leaves room for rural stops even if all connecting routes are in the city', () => {
		const route = stops(40);
		for (let index = 0; index < 20; index++) {
			route[index].connections = Array.from({ length: 15 }, (_, id) => connection(String(id), 3));
		}
		const ranked = rankContextStopLabels(route, 3);
		const eligible = (zoom: number) => ranked.filter((stop) => stop.context_label_min_zoom <= zoom);
		expect(ranked.slice(20, -1).some((stop) => stop.context_label_min_zoom === 10)).toBe(true);
		expect(eligible(10).length).toBeLessThan(eligible(11).length);
		expect(eligible(11).length).toBeLessThan(route.length);
		expect(eligible(13)).toHaveLength(route.length);
		expect(rankContextStopLabels(route, 3)).toEqual(ranked);
	});

	it('handles empty, single-stop, and circular routes', () => {
		expect(rankContextStopLabels([], 3)).toEqual([]);
		expect(rankContextStopLabels(stops(1), 3)[0].context_label_terminal).toBe(true);
		const route = stops(20);
		route.push(route[0]);
		const ranked = rankContextStopLabels(route, 3);
		expect(ranked.at(-1)).toMatchObject({
			context_label_terminal: true,
			context_label_terminal_end: true,
			context_label_min_zoom: 10
		});
	});

	it('does not treat a short antimeridian crossing as a long route', () => {
		const route = [179.99, 180, -179.99].map((longitude) => ({ longitude, latitude: 0 }));
		expect(rankContextStopLabels(route, 3)[1].context_label_min_zoom).toBeGreaterThan(10);
	});
});
