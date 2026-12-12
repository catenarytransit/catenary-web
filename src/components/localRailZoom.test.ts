import { describe, expect, it } from 'vitest';
import { localRailLayerMinZoom, shouldRequestLocalRail } from './localRailZoom';

describe('local rail vehicle zoom policy', () => {
	it('does not request desktop vehicles before the exact zoom 7 threshold', () => {
		for (const zoom of [4, 5, 6, 6.5, 6.999]) {
			expect(shouldRequestLocalRail(zoom, 1080)).toBe(false);
		}
		expect(shouldRequestLocalRail(7, 1080)).toBe(true);
		expect(shouldRequestLocalRail(8, 1080)).toBe(true);
	});

	it('raises desktop dots, bearings and context symbols without lowering label thresholds', () => {
		for (const zoom of [4, 4.5, 5, 5.5, 6, 7]) {
			expect(localRailLayerMinZoom(zoom, 1080)).toBe(7);
		}
		expect(localRailLayerMinZoom(8, 1080)).toBe(8);
		expect(localRailLayerMinZoom(9, 1080)).toBe(9);
	});

	it('requests small-screen vehicles at exact zoom 5 and preserves layer zooms', () => {
		expect(shouldRequestLocalRail(4, 390)).toBe(false);
		expect(shouldRequestLocalRail(4.5, 390)).toBe(false);
		expect(shouldRequestLocalRail(4.999, 390)).toBe(false);
		expect(shouldRequestLocalRail(5, 390)).toBe(true);
		expect(shouldRequestLocalRail(6, 390)).toBe(true);
		for (const zoom of [4, 4.5, 5, 5.5, 6, 7, 8, 9]) {
			expect(localRailLayerMinZoom(zoom, 390)).toBe(zoom);
		}
	});

	it('uses the existing 768px physical-screen breakpoint', () => {
		expect(shouldRequestLocalRail(5, 767)).toBe(true);
		expect(shouldRequestLocalRail(5, 768)).toBe(false);
		expect(localRailLayerMinZoom(4, 767)).toBe(4);
		expect(localRailLayerMinZoom(4, 768)).toBe(7);
	});
});
