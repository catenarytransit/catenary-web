import { describe, expect, it } from 'vitest';
import { parseShapeRoutes, railShapeVariants, railShapeZoomRanges, shapeRouteHits } from './railSegments';

describe('rail segments', () => {
	it('keeps original layer IDs and switches at zoom 12 without overlapping', () => {
		const layers = railShapeVariants({ id: 'metroshapes', type: 'line', source: 'localcityrailshapes', 'source-layer': 'data', minzoom: 5 });
		expect(layers.map(l => [l.id, l.minzoom, l.maxzoom])).toEqual([
			['metroshapes', 12, undefined],
			['metroshapes-railsegments', 5, 12],
			['metroshapes-railunprocessed', 5, 12]
		]);
		expect(railShapeZoomRanges(15)).toEqual({ detail: [15,24], overview: [12,12], overviewVisible: false });
		expect(railShapeZoomRanges(5)).toEqual({ detail: [12,24], overview: [5,12], overviewVisible: true });
	});
	it('does not alter bus layers', () => {
		const layer = { id: 'busshapes', type: 'line' as const, source: 'busshapes' };
		expect(railShapeVariants(layer)).toEqual([layer]);
	});
	it('decodes memberships without breaking quoted IDs', () => {
		expect(parseShapeRoutes('{"a,b","NULL",NULL,c}')).toEqual(['a,b','NULL','c']);
		expect(parseShapeRoutes('["a","b"]')).toEqual(['a','b']);
		expect(parseShapeRoutes('{}')).toEqual([]);
		expect(parseShapeRoutes('{"broken}')).toEqual([]);
	});
	it('opens each actual route on shared operator segments and deduplicates label/line hits', () => {
		const props = { chateau: 'nationalrailuk', routes: '{GW_A,GW_B}', route_label: 'Great Western Railway', color: '0a493e', text_color: 'ffffff', segment_id: 'hash' };
		const hits = shapeRouteHits([{source:'railsegments',properties:props},{source:'railsegments',properties:props}]);
		expect(hits.map(h => h.routeId)).toEqual(['GW_A','GW_B']);
		expect(hits[0].name).toContain('GW_A');
		expect(hits[0].color).toBe('#0a493e');
	});
	it('uses the explicit named line ID rather than the synthetic segment ID', () => {
		const hits = shapeRouteHits([{source:'railsegments',properties:{chateau:'nationalrailuk',route_id:'LO-WINDRUSH',shape_id:'hash',route_label:'Windrush Line',color:'dc2517'}}]);
		expect(hits[0].routeId).toBe('LO-WINDRUSH');
		expect(hits[0].name).toBe('Windrush Line');
	});
	it('keeps fallback route memberships and separates chateaux', () => {
		expect(shapeRouteHits([{source:'railunprocessed',properties:{chateau:'a',routes:'{r}'}},{source:'railunprocessed',properties:{chateau:'b',routes:'{r}'}}]).length).toBe(2);
	});
});
