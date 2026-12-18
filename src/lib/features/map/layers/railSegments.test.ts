import { describe, expect, it } from 'vitest';
import { parseShapeRoutes, shapeRouteHits, resolveShapeRouteHits } from './railSegments';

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
		expect(hits.map(h => h.name)).toEqual(['Great Western Railway', 'Great Western Railway']);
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

describe('deferred rail memberships', () => {
	const properties = {
		onestop_feed_id: 'f-sncb', chateau: 'sncb', group_id: 'SNCB', segment_id: 'a'.repeat(64),
		geometry_type: 'segment', scope: 'operator_map', route_type: 2
	};
	const slim = { source: 'intercityrailshapes', properties };
	const full = { ...slim, properties: { ...properties, routes: '["IC"]' } };
	it('keeps IDs only for navigation when resolving multiple corridors', async () => {
		const id = 'FR:Line::85c9b33c-99d6-4eb1-9be9-9ace0179c60d:';
		const hits = await resolveShapeRouteHits([slim], new AbortController().signal,
			async () => Response.json([{ chateau: 'fr', route_id: id, name: 'P33' },
				{ chateau: 'fr', route_id: 'opaque', name: 'opaque' }]));
		expect(hits.map(h => [h.routeId, h.name])).toEqual([[id, 'P33'], ['opaque', 'Rail']]);
	});
	it('looks up each segment once and merges inline hits', async () => {
		const bodies: unknown[] = [];
		const hits = await resolveShapeRouteHits([full, slim, slim], new AbortController().signal,
			async (_, init) => {
				bodies.push(JSON.parse(String(init?.body)));
				return Response.json([{ chateau: 'sncb', route_id: 'IC' },
					{ chateau: 'sncb', route_id: 'L', name: 'Local', color: 'abcdef' }]);
			});
		expect(bodies).toEqual([[{ onestop_feed_id: 'f-sncb', chateau: 'sncb',
			group_id: 'SNCB', segment_id: properties.segment_id }]]);
		expect(hits.map(h => h.routeId)).toEqual(['IC', 'L']);
		expect(hits[1].color).toBe('#abcdef');
	});
	it('keeps full tiles local and ignores cancelled lookups', async () => {
		let calls = 0;
		const request = async () => { calls++; return Response.json([]); };
		const c = new AbortController();
		expect(await resolveShapeRouteHits([full], c.signal, request)).toHaveLength(1);
		c.abort();
		expect(await resolveShapeRouteHits([slim], c.signal, request)).toEqual([]);
		expect(calls).toBe(0);
	});
});
