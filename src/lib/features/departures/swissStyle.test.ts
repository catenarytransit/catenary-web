import { describe, expect, it, vi } from 'vitest';
import { createSwissStyleChecker, createSwissStyleLookup, inSwissBounds } from './swissStyle';

const geometry = {
	type: 'FeatureCollection',
	features: [{
		type: 'Feature', properties: {},
		geometry: { type: 'Polygon', coordinates: [[[8, 46], [9, 46], [9, 47], [8, 47], [8, 46]]] }
	}]
};

describe('Swiss departure style', () => {
	it('rejects locations outside the Swiss bounding box without any request', async () => {
		const fetchGeometry = vi.fn<typeof fetch>();
		const lookup = createSwissStyleLookup(fetchGeometry);
		for (const [lat, lng] of [[34, -118], [51.5, -0.1], [48.85, 2.35], [47, 11], [null, null], [NaN, 8]]) {
			expect(await lookup(lat, lng)).toBe(false);
		}
		expect(fetchGeometry).not.toHaveBeenCalled();
		expect(inSwissBounds(45.81796, 5.95590)).toBe(true);
		expect(inSwissBounds(47.80845, 10.49217)).toBe(true);
	});

	it('shares the fetch and uses the actual polygon, not just the bounding box', async () => {
		const fetchGeometry = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(geometry)));
		const lookup = createSwissStyleLookup(fetchGeometry);
		expect(await Promise.all([lookup(46.5, 8.5), lookup(47.5, 8.5)])).toEqual([true, false]);
		expect(await lookup(46.5, 8.5)).toBe(true);
		expect(fetchGeometry).toHaveBeenCalledExactlyOnceWith('/switzerland.geojson');
	});

	it('retries a failed download', async () => {
		const fetchGeometry = vi.fn<typeof fetch>()
			.mockResolvedValueOnce(new Response('', { status: 503 }))
			.mockResolvedValueOnce(new Response(JSON.stringify(geometry)));
		const lookup = createSwissStyleLookup(fetchGeometry);
		await expect(lookup(46.5, 8.5)).rejects.toThrow('503');
		expect(await lookup(46.5, 8.5)).toBe(true);
		expect(fetchGeometry).toHaveBeenCalledTimes(2);
	});

	it('ignores a late result after navigating outside Switzerland or destroying the screen', async () => {
		let resolve!: (value: boolean) => void;
		const pending = new Promise<boolean>(r => { resolve = r; });
		const setStyle = vi.fn();
		const checker = createSwissStyleChecker(setStyle, () => pending);
		checker.check(46.5, 8.5);
		checker.check(48.85, 2.35);
		checker.check(46.5, 8.5);
		checker.dispose();
		resolve(true);
		await pending;
		expect(setStyle.mock.calls).toEqual([[false]]);
	});
});
