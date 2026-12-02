import { describe, expect, it } from 'vitest';
import { parseShapeRoutes, shapeRouteHits } from './railSegments';

describe('rail segments', () => {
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
	it('selects named segments on unified sources and retains every original route', () => {
		const hits = shapeRouteHits([
			{ source: 'localcityrailshapes', properties: { chateau: 'a', geometry_type: 'segment', route_id: 'metro', routes: '["metro"]' } },
			{ source: 'intercityrailshapes', properties: { chateau: 'a', geometry_type: 'original', routes: '["r1","r2"]' } }
		]);
		expect(hits.map(h => h.routeId)).toEqual(['metro','r1','r2']);
	});
});
