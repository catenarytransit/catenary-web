import { describe, expect, it } from 'vitest';
import polyline from '@mapbox/polyline';
import {
    itinerarySegments,
    itineraryDetailLegs,
    itineraryDisplaySegments,
    allocateTimelinePercentages,
    itineraryTimeMarkers,
    itineraryPreviewTimeGroups,
    itineraryTimeRow,
    formatWalkSegment,
    formatJourneyDuration,
    routeBadgeKind,
    legCoordinates,
    normalizePlan,
    routeColor,
    transitIcon,
    legTransitIcon,
    routeLabel,
    routeDetailLabel,
    resolveDepartureUnixSeconds,
    queryEdelweiss,
    streetRoutingRequest,
    DEFAULT_STREET_ROUTING_SETTINGS,
    walkingPaceToMetersPerSecond,
    cyclingKmhToMetersPerSecond,
    formatWalkingPace,
    walkingPaceToKilometresPerHour,
    walkingPaceToSliderPosition,
    walkingSliderPositionToPace,
    isStreetLeg,
    type EdelweissItinerary
} from './edelweiss';

import { itineraryGeoJson, itineraryStopGeoJson } from './mapRoutes';

const itinerary: EdelweissItinerary = {
	startTime: '2026-10-23T17:00:00Z',
	endTime: '2026-10-23T17:30:00Z',
	duration: 1800,
	legs: [
		{ mode:'WALK', duration:300, from:{lat:34,lon:-118,name:'From'},to:{lat:34.01,lon:-118.01,name:'Stop'} },
		{ mode:'BUS', duration:1200, routeColor:'FF0000',
			legGeometry:{points:polyline.encode([[34.01,-118.01],[34.02,-118.02],[34.03,-118.03]],6),precision:6,length:3} },
		{ mode:'WALK', duration:300, from:{lat:34.03,lon:-118.03,name:'Stop'},to:{lat:34.04,lon:-118.04,name:'To'} }
	]
};
describe('Edelweiss geometry and itinerary presentation', () => {
	it('uses a fresh now timestamp or the exact selected departure time', () => {
		expect(resolveDepartureUnixSeconds(1_790_000_000, true, 1_800_000_010.9)).toBe(1_800_000_010);
		expect(resolveDepartureUnixSeconds(1_790_000_000.8, false, 1_800_000_010)).toBe(1_790_000_000);
	});

	it('converts walking/running pace and cycling speed without unit errors', () => {
		expect(walkingPaceToMetersPerSecond(600)).toBeCloseTo(1000 / 600, 8);
		expect(cyclingKmhToMetersPerSecond(18)).toBeCloseTo(5, 8);
		expect(formatWalkingPace(345)).toBe('5:45 min/km');
		expect(formatWalkingPace(840)).toBe('14:00 min/km');
		expect(walkingPaceToKilometresPerHour(600)).toBeCloseTo(6, 8);
		expect(walkingPaceToKilometresPerHour(840)).toBeCloseTo(3600 / 840, 8);
		expect(() => walkingPaceToMetersPerSecond(0)).toThrow(RangeError);
	});

	it('uses increasing walking slider values for faster walking speeds', () => {
		const slowPace = walkingSliderPositionToPace(240);
		const fastPace = walkingSliderPositionToPace(1200);
		expect(slowPace).toBe(1200); // 20:00 min/km, 3 km/h
		expect(fastPace).toBe(240); // 4:00 min/km, 15 km/h
		expect(walkingPaceToKilometresPerHour(fastPace))
			.toBeGreaterThan(walkingPaceToKilometresPerHour(slowPace));
		expect(walkingPaceToSliderPosition(840)).toBe(600);
		for (const pace of [240, 600, 840, 1200]) {
			expect(walkingSliderPositionToPace(walkingPaceToSliderPosition(pace))).toBe(pace);
		}
	});

	it('serializes walking and cycling mode and SI speed for both transit ends', () => {
		expect(streetRoutingRequest({
			mode: 'WALK', walkingPaceSecondsPerKm: 600, cyclingSpeedKmH: 18
		})).toMatchObject({
			preTransitModes: ['WALK'], postTransitModes: ['WALK'],
			pedestrianSpeed: 1000 / 600, cyclingSpeed: 5,
			maxPreTransitTime: 900, maxPostTransitTime: 900, maxDirectTime: 1800
		});
		expect(streetRoutingRequest({
			mode: 'BIKE', walkingPaceSecondsPerKm: 600, cyclingSpeedKmH: 18
		})).toMatchObject({
			preTransitModes: ['BIKE'], postTransitModes: ['BIKE'],
			pedestrianSpeed: 1000 / 600, cyclingSpeed: 5,
			maxPreTransitTime: 1800, maxPostTransitTime: 1800, maxDirectTime: 1800
		});
		expect(DEFAULT_STREET_ROUTING_SETTINGS.cyclingSpeedKmH).toBe(16);
		expect(streetRoutingRequest({
			mode: 'BIKE', walkingPaceSecondsPerKm: 840, cyclingSpeedKmH: 16,
			maxPreTransitTimeSeconds: 600, maxPostTransitTimeSeconds: 1200,
			maxDirectTimeSeconds: 2400
		})).toMatchObject({
			maxPreTransitTime: 600, maxPostTransitTime: 1200, maxDirectTime: 2400,
			cyclingSpeed: 16 / 3.6
		});
		expect(isStreetLeg('BIKE')).toBe(true);
		expect(isStreetLeg('WALK')).toBe(true);
		expect(isStreetLeg('BUS')).toBe(false);
	});

	it('passes walking/cycling speed preferences through the API request', async () => {
		let payload: Record<string, unknown> | undefined;
		const oldFetch = globalThis.fetch;
		globalThis.fetch = (async (_url, init) => {
			payload = JSON.parse(String(init?.body));
			return new Response(JSON.stringify({itineraries: [], direct: []}), {status: 200});
		}) as typeof fetch;
		try {
			await queryEdelweiss(
				{lat:34,lon:-118}, {lat:34.1,lon:-118.1},
				1800000000, new AbortController().signal, false,
				{mode:'BIKE',walkingPaceSecondsPerKm:480,cyclingSpeedKmH:21.6,maxPreTransitTimeSeconds:720,maxPostTransitTimeSeconds:1320,maxDirectTimeSeconds:1800}
			);
			expect(payload).toMatchObject({
				preTransitModes:['BIKE'], postTransitModes:['BIKE'],
				pedestrianSpeed:1000 / 480, cyclingSpeed:6,
				maxPreTransitTime:720, maxPostTransitTime:1320, maxDirectTime:1800
			});
		} finally {
			globalThis.fetch = oldFetch;
		}
	});

	it('sends an exclusive departure or arrival time field according to the mode', async () => {
		const calls: Record<string, unknown>[] = [];
		const oldFetch = globalThis.fetch;
		globalThis.fetch = (async (_url, init) => {
			calls.push(JSON.parse(String(init?.body)));
			return new Response(JSON.stringify({itineraries: [], direct: []}), {status: 200});
		}) as typeof fetch;
		try {
			const start = {lat:34,lon:-118};
			const end = {lat:34.1,lon:-118.1};
			const signal = new AbortController().signal;
			await queryEdelweiss(start, end, 1800000000, signal);
			await queryEdelweiss(start, end, 1800000001, signal, true);
			expect(calls[0]).toMatchObject({departure_unix_seconds:1800000000});
			expect(calls[0]).not.toHaveProperty('arrival_unix_seconds');
			expect(calls[1]).toMatchObject({arrival_unix_seconds:1800000001});
			expect(calls[1]).not.toHaveProperty('departure_unix_seconds');
		} finally { globalThis.fetch = oldFetch; }
	});

	it('shows only interchange points between transit legs', () => {
		expect(legTransitIcon({mode:'TRANSIT',routeType:3})).toBe('bus');
		expect(legTransitIcon({mode:'TRANSIT',routeType:2})).toBe('train');
		expect(routeLabel({mode:'BUS',routeId:'R42'})).toBe('R42');
		const journey: EdelweissItinerary = {...itinerary,legs:[
			{mode:'BUS',from:{lat:34,lon:-118,name:'Board'},to:{lat:34.1,lon:-118.1,name:'Transfer'}},
			{mode:'WALK',from:{lat:34.1,lon:-118.1,name:'Transfer'},to:{lat:34.2,lon:-118.2,name:'Transfer 2'}},
			{mode:'RAIL',from:{lat:34.2,lon:-118.2,name:'Transfer 2'},to:{lat:34.3,lon:-118.3,name:'Arrive'}}
		]};
		const stops = itineraryStopGeoJson(journey).features;
		expect(stops.map(stop=>stop.properties.kind)).toEqual(['transfer','transfer']);
		expect(stops.map(stop=>stop.geometry.coordinates)).toEqual([[-118.1,34.1],[-118.2,34.2]]);
		expect(itineraryStopGeoJson(undefined).features).toEqual([]);
		expect(itineraryStopGeoJson({...journey,legs:journey.legs.slice(0,1)}).features).toEqual([]);
	});
	it('deduplicates identical transfer coordinates and excludes invalid points', () => {
		const point = { lat: 34.1, lon: -118.1, name: 'Shared platform' };
		const journey: EdelweissItinerary = {
			startTime: itinerary.startTime, endTime: itinerary.endTime,
			legs: [
				{ mode: 'BUS', to: point },
				{ mode: 'WALK', from: point, to: point },
				{ mode: 'RAIL', from: point, to: { lat: NaN, lon: 0, name: 'Invalid' } },
				{ mode: 'BUS', from: { lat: NaN, lon: 0, name: 'Invalid' } }
			]
		};
		expect(itineraryStopGeoJson(journey).features.map(f => f.geometry.coordinates))
			.toEqual([[-118.1, 34.1]]);
	});
	it('decodes MOTIS six-digit leg geometry in lon-lat order', () => {
		expect(legCoordinates(itinerary.legs[1])).toEqual([[-118.01,34.01],[-118.02,34.02],[-118.03,34.03]]);
	});
	it('colors transit legs and marks walking legs as dotted', () => {
		const segments = itinerarySegments(itinerary);
		expect(segments.map(s=>s.walking)).toEqual([true,false,true]);
		expect(segments[1].color).toBe('#FF0000');
		const geo = itineraryGeoJson([itinerary],0);
		expect(geo.features).toHaveLength(3);
		expect(geo.features[1].geometry.coordinates).toHaveLength(3);
		expect(geo.features.every(f=>f.properties.active)).toBe(true);
	});
	it('chooses the correct SBB pictogram for common transit modes', () => {
		expect(transitIcon('BUS')).toBe('bus');
		expect(transitIcon('SUBWAY')).toBe('metro');
		expect(transitIcon('TRAM')).toBe('tram');
		expect(transitIcon('RAIL')).toBe('train');
		expect(transitIcon('FERRY')).toBeNull();
		const named = itinerarySegments({...itinerary, legs: [
			{mode: 'BUS', routeShortName: '720', routeColor: '123456'}
		]});
		expect(named[0].routeName).toBe('720');
		expect(named[0].icon).toBe('bus');
	});
	it('renders walking start, transit start/end and walking end as four timestamps', () => {
		const timed: EdelweissItinerary = {
			startTime: '2026-10-23T17:00:00Z', endTime: '2026-10-23T17:30:00Z',
			legs: [
				{mode:'WALK', endTime:'2026-10-23T17:05:00Z'},
				{mode:'BUS', startTime:'2026-10-23T17:05:00Z', endTime:'2026-10-23T17:25:00Z'},
				{mode:'WALK', startTime:'2026-10-23T17:25:00Z'}
			]
		};
		expect(itineraryTimeMarkers(timed)).toEqual([
			{time:'2026-10-23T17:00:00Z',transit:false},
			{time:'2026-10-23T17:05:00Z',transit:true},
			{time:'2026-10-23T17:25:00Z',transit:true},
			{time:'2026-10-23T17:30:00Z',transit:false}
		]);
		expect(itineraryTimeMarkers({...timed,legs:timed.legs.slice(0,2)})).toHaveLength(3);
		expect(itineraryTimeMarkers({...timed,legs:timed.legs.slice(1)})).toEqual([
			{time:timed.startTime, transit:true}, {time:timed.endTime, transit:true}
		]);
		expect(itineraryTimeMarkers({...timed,legs:[timed.legs[0]]})).toEqual([
			{time:timed.startTime, transit:false}, {time:timed.endTime, transit:false}
		]);
	});
	it('groups access and egress times around a standalone duration', () => {
		const trip: EdelweissItinerary = {
			startTime:'2026-10-23T17:00:00Z', endTime:'2026-10-23T17:30:00Z',
			legs:[
				{mode:'WALK',endTime:'2026-10-23T17:05:00Z'},
				{mode:'BUS',startTime:'2026-10-23T17:05:00Z',endTime:'2026-10-23T17:25:00Z'},
				{mode:'WALK',startTime:'2026-10-23T17:25:00Z'}
			]
		};
		expect(itineraryPreviewTimeGroups(trip)).toEqual({
			departure:[{time:trip.startTime,transit:false},{time:trip.legs[1].startTime,transit:true}],
			arrival:[{time:trip.legs[1].endTime,transit:true},{time:trip.endTime,transit:false}]
		});
		const transitFirst = {...trip, legs:trip.legs.slice(1)};
		expect(itineraryPreviewTimeGroups(transitFirst)).toEqual({
			departure:[{time:trip.startTime,transit:true}],
			arrival:[{time:trip.legs[1].endTime,transit:true},{time:trip.endTime,transit:false}]
		});
	});

	it('uses only bold endpoints when access and egress walks are shorter than 25m', () => {
		const shortPath = polyline.encode([[34,-118],[34,-117.9999]],6);
		const trip: EdelweissItinerary = {
			startTime:'2026-10-23T17:00:00Z', endTime:'2026-10-23T17:30:00Z',
			legs:[
				{mode:'WALK',legGeometry:{points:shortPath,precision:6}},
				{mode:'RAIL',startTime:'2026-10-23T17:01:00Z',endTime:'2026-10-23T17:29:00Z'},
				{mode:'WALK',legGeometry:{points:shortPath,precision:6}}
			]
		};
		expect(itineraryPreviewTimeGroups(trip)).toEqual({
			departure:[{time:trip.startTime,transit:true}],
			arrival:[{time:trip.endTime,transit:true}]
		});
		const noGeometry = {...trip, legs:[{mode:'WALK'},trip.legs[1],{mode:'WALK'}]};
		expect(itineraryPreviewTimeGroups(noGeometry).departure).toHaveLength(2);
		expect(itineraryPreviewTimeGroups(noGeometry).arrival).toHaveLength(2);
		const directWalk = {...trip,legs:[{mode:'WALK'}]};
		expect(itineraryPreviewTimeGroups(directWalk)).toEqual({
			departure:[{time:trip.startTime,transit:false}],
			arrival:[{time:trip.endTime,transit:false}]
		});
	});

	it('does not invent unknown boarding times', () => {
		const times = itineraryTimeMarkers({...itinerary, legs: [
			{mode:'WALK'}, {mode:'BUS', endTime:'2026-10-23T17:25:00Z'}, {mode:'WALK'}
		]});
		expect(times).toEqual([
			{time:itinerary.startTime, transit:false},
			{time:'2026-10-23T17:25:00Z', transit:true},
			{time:itinerary.endTime, transit:false}
		]);
	});
	it('groups consecutive walking legs only on the details screen', () => {
		const start = '2026-10-23T17:00:00Z';
		const journey: EdelweissItinerary = { startTime: start, endTime: '2026-10-23T17:30:00Z', legs: [
			{ mode: 'WALK', duration: 120, startTime: start, endTime: '2026-10-23T17:02:00Z',
				legGeometry: { points: polyline.encode([[34, -118], [34, -117.999]], 6), precision: 6 } },
			{ mode: 'FOOT', duration: 180, startTime: '2026-10-23T17:02:00Z', endTime: '2026-10-23T17:05:00Z',
				legGeometry: { points: polyline.encode([[34, -117.999], [34, -117.997]], 6), precision: 6 } },
			{ mode: 'BUS', duration: 900 },
			{ mode: 'WALK', duration: 75 },
			{ mode: 'WALK', duration: 45 }
		]};
		const details = itineraryDetailLegs(journey);
		expect(details.map(item => item.sourceIndex)).toEqual([0, 2, 3]);
		expect(details.map(item => item.leg.mode)).toEqual(['WALK', 'BUS', 'WALK']);
		expect(details[0].walkingSeconds).toBe(300);
		expect(details[0].walkingMeters).toBeGreaterThan(200);
		expect(details[2].walkingSeconds).toBe(120);
		expect(details[2].walkingMeters).toBeNull();
		expect(details[0].leg).toBe(journey.legs[0]);
		expect(journey.legs).toHaveLength(5);
		expect(itinerarySegments(journey)).toHaveLength(5);
	});
	it('does not invent walking duration or distance when a constituent value is missing', () => {
		const journey: EdelweissItinerary = { ...itinerary, legs: [
			{ mode: 'WALK', duration: 90 },
			{ mode: 'WALK' },
			{ mode: 'TRAIN', duration: 600 },
			{ mode: 'WALK', startTime: '2026-10-23T17:20:00Z', endTime: '2026-10-23T17:21:30Z' }
		]};
		const details = itineraryDetailLegs(journey);
		expect(details.map(item => item.sourceIndex)).toEqual([0, 2, 3]);
		expect(details[0].walkingSeconds).toBeNull();
		expect(details[0].walkingMeters).toBeNull();
		expect(details[2].walkingSeconds).toBe(90);
		expect(itineraryDetailLegs({ ...journey, legs: [] })).toEqual([]);
	});
	it('combines consecutive walking legs for cards, not map geometry', () => {
		const merged = { ...itinerary, legs: [
			{mode:'WALK',duration:180}, {mode:'FOOT',duration:300},
			{mode:'RAIL',duration:600,routeShortName:'RE1'},
			{mode:'WALK',duration:120}, {mode:'WALK',duration:60}
		]};
		const display = itineraryDisplaySegments(merged);
		expect(display.map(x=>x.walking)).toEqual([true,false,true]);
		expect(display.map(x=>x.duration)).toEqual([480,600,180]);
		expect(itinerarySegments(merged)).toHaveLength(5);
		expect(formatWalkSegment(display[0])).toBe("8'");
	});
	it('marks internal walking transfers as silent segments and does not merge them with egress', () => {
		const trip: EdelweissItinerary = {
			startTime: itinerary.startTime, endTime: itinerary.endTime,
			legs: [
				{mode:'WALK', duration:60},
				{mode:'BUS', duration:600},
				{mode:'WALK', duration:45},
				{mode:'WALK', duration:75},
				{mode:'RAIL', duration:720},
				{mode:'WALK', duration:180}
			]
		};
		const segments = itineraryDisplaySegments(trip);
		expect(segments.map(x=>x.transfer)).toEqual([false,false,true,false,false]);
		expect(segments[2].walking).toBe(true);
		expect(segments[2].duration).toBe(120);
		expect(segments[4].duration).toBe(180);
	});
	it('hides short transfers between two trains longer than for mixed-mode interchanges', () => {
		const train = {mode:'RAIL',routeType:2,duration:600};
		const metro = {mode:'SUBWAY',routeType:1,duration:600};
		const walk = {mode:'WALK',duration:390};
		const journey = {...itinerary, legs:[train,walk,train]};
		expect(itineraryDisplaySegments(journey).map(segment=>segment.mode)).toEqual(['RAIL','RAIL']);
		expect(itineraryDisplaySegments({...journey, legs:[train,{...walk,duration:421},train]}).map(s=>s.mode)).toEqual(['RAIL','WALK','RAIL']);
		expect(itineraryDisplaySegments({...journey, legs:[metro,walk,train]}).map(s=>s.mode)).toEqual(['SUBWAY','WALK','RAIL']);
	});
	it('allocates a smaller minimum width to walking transfers', () => {
		const segments = [{duration:3600}, {duration:5,transfer:true}, {duration:3600}];
		const percentages = allocateTimelinePercentages(segments,300);
		expect(percentages[1]*3).toBeCloseTo(16,5);
		expect(percentages.reduce((a,b)=>a+b,0)).toBeCloseTo(100,8);
		const ordinary = allocateTimelinePercentages(segments.map(x=>({...x,transfer:false})),300);
		expect(ordinary[1]*3).toBeCloseTo(26,5);
		const narrow = allocateTimelinePercentages(segments,40);
		expect(narrow.reduce((a,b)=>a+b,0)).toBeCloseTo(100,8);
		expect(narrow.every(n=>n>0)).toBe(true);
	});
	it('reserves space for a short National Rail segment’s train number and logo', () => {
		const segments = [{duration:3600}, {duration:5,nationalRailTrainNumber:'1A23',nationalRailOperatorIcon:'GreaterWesternRailway.svg'}, {duration:3600}];
		const percentages = allocateTimelinePercentages(segments,300);
		expect(percentages[1]*3).toBeCloseTo(68,5);
		expect(percentages.reduce((a,b)=>a+b,0)).toBeCloseTo(100,8);
		const narrow = allocateTimelinePercentages(segments,40);
		expect(narrow.reduce((a,b)=>a+b,0)).toBeCloseTo(100,8);
	});
	it('fits proportional durations into exactly the available width with short-leg minimums', () => {
		const durations = [5, 5, 600, 20].map(duration=>({duration}));
		const widths = allocateTimelinePercentages(durations,300,26);
		expect(widths.reduce((a,b)=>a+b,0)).toBeCloseTo(100,8);
		expect(widths[0] * 3).toBeGreaterThanOrEqual(25.99);
		expect(widths[2]).toBeGreaterThan(widths[1]);
		const tiny = allocateTimelinePercentages(Array.from({length:20},()=>({duration:1})),70,26);
		expect(tiny.reduce((a,b)=>a+b,0)).toBeCloseTo(100,8);
		expect(tiny.every(w=>w>0)).toBe(true);
		expect(allocateTimelinePercentages([],300)).toEqual([]);
	});
	it('sums real walking geometry length, and hides missing distances', () => {
		const path = polyline.encode([[0,0],[0,0.009]],6);
		const trip = {...itinerary,legs:[
			{mode:'WALK',duration:240,legGeometry:{points:path,precision:6}},
			{mode:'WALK',duration:240,legGeometry:{points:path,precision:6}}
		]};
		const walk = itineraryDisplaySegments(trip)[0];
		expect(walk.distanceMeters).toBeGreaterThan(1900);
		expect(formatWalkSegment(walk)).toBe("8' - 2km");
		const unavailable = itineraryDisplaySegments({...trip, legs:[trip.legs[0],{mode:'WALK',duration:240}]})[0];
		expect(formatWalkSegment(unavailable)).toBe("8'");
	});
	it('places total duration between first transit and last transit times', () => {
		const timed = {...itinerary, duration:30600, legs:[
			{mode:'WALK',endTime:'2026-10-23T17:05:00Z'},
			{mode:'RAIL',startTime:'2026-10-23T17:05:00Z',endTime:'2026-10-23T17:25:00Z'},
			{mode:'WALK'}
		]};
		expect(formatJourneyDuration(timed)).toBe('8 h 30 min');
		expect(itineraryTimeRow(timed).map(x=>x.kind)).toEqual(['time','time','duration','time','time']);
		expect(itineraryTimeRow({...timed,legs:timed.legs.slice(1)}).map(x=>x.kind))
			.toEqual(['time','duration','time']);
	});
	it('uses chateau to recognize MTA, RATP, and German S-Bahn badges', () => {
		expect(routeBadgeKind({mode:'SUBWAY',chateau:'nyct',routeId:'A',routeShortName:'A'})).toBe('mta');
		expect(routeBadgeKind({mode:'SUBWAY',chateau:'île~de~france~mobilités',routeShortName:'14'})).toBe('ratp');
		expect(routeBadgeKind({mode:'RAIL',chateau:'deutschland',routeShortName:'S8'})).toBe('sbahn');
		expect(routeBadgeKind({mode:'RAIL',chateau:'vbb',routeShortName:'S1'})).toBe('sbahn');
		expect(routeBadgeKind({mode:'RAIL',chateau:'schweiz',routeShortName:'IC5'})).toBe('sbb');
		expect(routeBadgeKind({mode:'SUBWAY',chateau:'other',routeShortName:'14'})).toBe('standard');
	});
	it.each(['schweiz', 'ch'])('preserves Swiss line labels and badges for %s', (chateau) => {
		const leg = {mode: 'RAIL', chateau, routeShortName: 'IC5', tripShortName: '1234'};
		expect(routeLabel(leg)).toBe('IC5');
		expect(routeBadgeKind(leg)).toBe('sbb');
		const [segment] = itinerarySegments({...itinerary, legs: [leg]});
		expect(segment).toMatchObject({routeName: 'IC5', badgeKind: 'sbb', badgeName: 'IC5'});
	});
	it('uses route names for ordinary rail routes, including Germany and Switzerland', () => {
		for (const chateau of ['deutschland', 'amtrak', 'trenitalia']) {
			const leg = {mode:'RAIL',chateau,routeShortName:'RE1 Line',routeLongName:'Regional Express',tripShortName:'6'};
			expect(routeLabel(leg)).toBe('RE1');
			expect(routeBadgeKind(leg)).toBe('standard');
			expect(itineraryDisplaySegments({...itinerary,legs:[leg]})[0].routeName).toBe('RE1');
		}
		expect(routeLabel({mode:'RAIL',chateau:'amtrak',routeLongName:'Coast Starlight',tripShortName:'14'})).toBe('Coast Starlight');
		expect(routeLabel({mode:'RAIL',chateau:'amtrak',tripShortName:'14'})).toBe('14');
		expect(routeLabel({mode:'BUS',routeShortName:'17',tripShortName:'1234'})).toBe('17');
	});
	it('preserves SNCF train numbers instead of the route designation', () => {
		const leg = {mode:'RAIL',chateau:'sncf',routeShortName:'TGV',tripShortName:'8421'};
		expect(routeLabel(leg)).toBe('8421');
		expect(routeBadgeKind(leg)).toBe('standard');
		expect(routeLabel({mode:'RAIL',chateau:'sncf',routeShortName:'TER'})).toBe('TER');
	});
	it('uses DB Fernverkehr agency IDs to select individual train designations', () => {
		for (const agencyId of ['12681', '13557', '10918']) {
			const leg = {mode:'RAIL',chateau:'deutschland',agencyId,routeShortName:'ICE',tripShortName:'000123'};
			expect(routeLabel(leg)).toBeTruthy();
			expect(routeLabel(leg)).not.toBe('ICE');
			expect(routeBadgeKind(leg)).toBe('standard');
		}
		expect(routeLabel({mode:'RAIL',chateau:'deutschland',agencyId:'other',routeShortName:'ICE',tripShortName:'123'})).toBe('ICE');
		expect(routeLabel({mode:'RAIL',chateau:'deutschland',routeShortName:'ICE',tripShortName:'123'})).toBe('ICE');
		expect(routeLabel({mode:'RAIL',chateau:'deutschland',agencyId:'12681',routeShortName:'ICE'})).toBe('ICE');
	});
	it('shows UK National Rail operators and preserves urban rail line exceptions', () => {
		expect(routeLabel({mode:'RAIL',chateau:'nationalrailuk',routeShortName:'GWR',tripShortName:'1A23'})).toBe('Great Western Railway');
		expect(routeLabel({mode:'RAIL',chateau:'nationalrailuk',routeShortName:'GWR'})).toBe('Great Western Railway');
		for (const agencyId of ['TW','ME','LO','XR','HX']) {
			const leg = {mode:'RAIL',chateau:'nationalrailuk',agencyId,routeShortName:'Urban rail',tripShortName:'1A23'};
			expect(routeLabel(leg)).toBe('Urban rail');
		}
		expect(routeLabel({mode:'RAIL',chateau:'nationalrailuk',routeShortName:'LO-OVERGROUND',tripShortName:'1A23'})).toBe('LO-OVERGROUND');
		expect(routeLabel({mode:'RAIL',chateau:'nationalrailuk',routeShortName:'GWR',agencyId:'GW',tripShortName:'1A23'})).toBe('Great Western Railway');
	});
	it('uses the supplied operator name rather than the generated origin-to-destination route', () => {
		const leg = {mode:'RAIL',chateau:'nationalrailuk',agencyId:'GC',agencyName:'Grand Central',
			routeId:'GC_LONDON',routeLongName:'London to York',tripShortName:'1A23'};
		expect(routeLabel(leg)).toBe('Grand Central');
		expect(itinerarySegments({...itinerary,legs:[leg]})[0].routeName).toBe('Grand Central');
		expect(itineraryDisplaySegments({...itinerary,legs:[leg]})[0].routeName).toBe('Grand Central');
		expect(routeDetailLabel(leg)).toBe('1A23 · London to York');
		expect(routeLabel({...leg,agencyName:null,agencyId:null,routeId:'GW_PADDINGTON'})).toBe('Great Western Railway');
	});
	it.each(['Lioness','Mildmay','Windrush','Weaver','Suffragette','Liberty'])('shows the Overground %s line', name => {
		const leg = {mode:'RAIL',chateau:'nationalrailuk',agencyId:'LO',agencyName:'London Overground',
			routeId:'LO-'+name.toUpperCase(),routeShortName:null,routeLongName:name+' Line',tripShortName:'1A23'};
		expect(routeLabel(leg)).toBe(name);
		expect(itineraryDisplaySegments({...itinerary,legs:[leg]})[0].routeName).toBe(name);
		expect(routeLabel({...leg,agencyId:null,agencyName:null,routeLongName:null})).toBe(name);
		expect(routeLabel({...leg,agencyId:null,agencyName:null,routeId:null})).toBe(name);
		expect(routeLabel({...leg,routeShortName:'London Overground'})).toBe(name);
	});
	it('recognizes LA Metro symbols only for its tram and metro lines', () => {
		for (const line of ['A','B','C','D','E','K']) {
			for (const mode of ['TRAM','METRO','SUBWAY','LIGHT_RAIL']) {
				expect(routeBadgeKind({mode,chateau:'metro~losangeles',routeShortName:`${line} Line`})).toBe('lametro');
			}
		}
		expect(routeBadgeKind({mode:'BUS',chateau:'metro~losangeles',routeShortName:'A'})).toBe('standard');
		expect(routeBadgeKind({mode:'TRAM',chateau:'other',routeShortName:'A'})).toBe('standard');
		expect(routeBadgeKind({mode:'METRO',chateau:'metro~losangeles',routeShortName:'G'})).toBe('standard');
	});
	it('resolves LA Metro long names with null short names to bundled symbol letters', () => {
		for (const line of ['A', 'B', 'C', 'D', 'E', 'K']) {
			for (const chateau of ['metro~losangeles', undefined]) {
				const [segment] = itinerarySegments({...itinerary, legs:[{
					mode: 'TRAM', routeType: 0, chateau,
					routeShortName: null, routeLongName: `Metro ${line} Line`,
					routeId: '803', routeColor: '#58A738', routeTextColor: '#FFFFFF'
				}]});
				expect(segment).toMatchObject({badgeKind: 'lametro', badgeName: line, routeName: line});
			}
		}
	});
	it('limits LA Metro name normalization to its rail services', () => {
		for (const leg of [
			{mode:'BUS', chateau:'metro~losangeles', routeLongName:'Metro C Line'},
			{mode:'TRAM', chateau:'other', routeLongName:'Metro C Line'},
			{mode:'TRAM', routeShortName:'C'},
			{mode:'TRAM', routeLongName:'C Line'},
			{mode:'TRAM', routeId:'803'},
			{mode:'TRAM', routeLongName:'Metro G Line'}
		]) expect(routeBadgeKind(leg)).toBe('standard');
	});
	it('recognizes RATP and NYC mode aliases and cleans line suffixes', () => {
		expect(routeBadgeKind({mode:'METRO',chateau:'nyct',routeShortName:'A Line',routeId:'opaque-id'})).toBe('mta');
		expect(routeBadgeKind({mode:'METRO',chateau:'île~de~france~mobilités',routeShortName:'14'})).toBe('ratp');
		expect(routeBadgeKind({mode:'TRAIN',chateau:'île~de~france~mobilités',routeShortName:'B',tripShortName:'1234'})).toBe('ratp');
		expect(routeBadgeKind({mode:'BUS',chateau:'île~de~france~mobilités',routeShortName:'14'})).toBe('standard');
	});
	it('keeps RATP line symbols independent of train numbers in the preview', () => {
		const [segment] = itinerarySegments({...itinerary, legs:[{mode:'TRAIN',chateau:'île~de~france~mobilités',routeShortName:'B',tripShortName:'1234'}]});
		expect(segment).toMatchObject({routeName:'1234',badgeName:'B',badgeKind:'ratp'});
	});
	it('prefers train identifiers across rail aliases and GTFS type fallbacks', () => {
		for (const leg of [{mode:'COMMUTER_RAIL'}, {mode:'INTERCITY_RAIL'}, {mode:'TRANSIT',routeType:2}]) {
			expect(routeLabel({...leg,routeShortName:'Regional Line',tripShortName:' 123 '})).toBe('123');
			expect(routeLabel({...leg,chateau:'nationalrailuk',routeLongName:'Great Western Railway',routeId:'GW-1'})).toBe('Great Western Railway');
		}
		expect(routeLabel({mode:'RAIL',routeShortName:'RE1',tripShortName:' '})).toBe('RE1');
	});
	it('preserves the established UK urban rail route-name exceptions', () => {
		for (const name of ['TW-METRO','ME-WIRRAL','XR-ELIZABETH','HX-HEATHROW','London Overground']) {
			expect(routeLabel({mode:'TRAIN',chateau:'nationalrailuk',routeShortName:name,tripShortName:'1A23'})).toBe(name);
		}
		expect(routeLabel({mode:'RAIL',chateau:'nationalrailuk',routeLongName:'Elizabeth Line',tripShortName:'123'})).toBe('Elizabeth');
	});
	it('removes only trailing Line from route names', () => {
		expect(routeLabel({mode:'BUS',routeShortName:' Orange Line '})).toBe('Orange');
		expect(routeLabel({mode:'BUS',routeLongName:'Line Road Line'})).toBe('Line Road');
		expect(routeLabel({mode:'TRAIN',tripShortName:'Special Line'})).toBe('Special Line');
	});
	it('does not invent straight transit alignments when geometry is missing', () => {
		expect(legCoordinates({mode:'RAIL',from:{lat:34,lon:-118,name:'A'},to:{lat:35,lon:-117,name:'B'}})).toEqual([]);
	});
	it('rejects invalid CSS colors from upstream', () => {
		expect(routeColor('red; background:url(x)')).toBe('#087b8b');
	});
	it('preserves backend transit ordering and keeps direct journeys after transit', () => {
		const later = {...itinerary,startTime:'2026-10-23T18:00:00Z'};
		const earlier = {...itinerary,startTime:'2026-10-23T16:00:00Z'};
		const direct = {...itinerary,startTime:'2026-10-23T15:00:00Z'};
		const items = normalizePlan({itineraries:[later, earlier],direct:[direct]});
		expect(items).toHaveLength(3);
		expect(items.map(it => it.startTime)).toEqual([
			later.startTime, earlier.startTime, direct.startTime
		]);
	});
});
