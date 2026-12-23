import { beforeEach, describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { addMessages, init, locale } from 'svelte-i18n';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

addMessages('en', en);
addMessages('fr', fr);
init({ fallbackLocale: 'en', initialLocale: 'en' });
beforeEach(() => locale.set('en'));
import TripItineraryDetails from './TripItineraryDetails.svelte';
import JourneyPreviewTimeline from './JourneyPreviewTimeline.svelte';
import type { EdelweissLeg } from '$lib/features/directions/edelweiss';

const leg: EdelweissLeg = {
	mode: 'BUS',
	startTime: '2026-11-14T08:00:00Z',
	endTime: '2026-11-14T08:10:00Z',
	chateau: 'test',
	tripId: 'trip',
	tripStartDate: '20261114',
	tripStartTime: '00:00:00',
	from: { name: 'A', stopId: 'a', lat: 0, lon: 0 },
	to: { name: 'B', stopId: 'b', lat: 0, lon: 0 }
};
function details(connection: EdelweissLeg, expandedStops: Record<number, boolean> = {}) {
	return render(TripItineraryDetails, {
		props: {
			itinerary: { startTime: leg.startTime!, endTime: leg.endTime!, legs: [connection] },
			expandedStops,
			originName: 'A',
			destinationName: 'B',
			onBack: () => {}
		}
	}).body;
}
describe('trip info link', () => {
	it('renders even when there are no intermediate stops', () => {
		expect(details(leg)).toContain('Trip info');
		expect(details(leg)).toContain('chevron_right');
	});
	it('appears before the intermediate stop summary', () => {
		const html = details({ ...leg, intermediateStops: [{ name: 'Middle' }] });
		expect(html.indexOf('Trip info')).toBeLessThan(html.indexOf('1 stop'));
	});
	it('restores expanded intermediate stops from the planner session', () => {
		const connection = { ...leg, intermediateStops: [{ name: 'Restored middle stop' }] };
		expect(details(connection)).not.toContain('Restored middle stop');
		expect(details(connection, { 0: true })).toContain('Restored middle stop');
	});
	it('keeps Trip info enabled without optional segment metadata or service date', () => {
		for (const incomplete of [{tripStartDate:null}, {from:null}, {to:null}, {startTime:undefined}]) {
			const html = details({...leg,...incomplete});
			expect(html).toContain('Trip info');
			expect(html).not.toContain('missing trip identifier');
		}
	});
	it('shows a disabled Trip info button with an explanation when the trip cannot be identified', () => {
		const html = details({ ...leg, tripId: null });
		expect(html).toContain('Trip info');
		expect(html).toMatch(/<button[^>]*disabled[^>]*title="Trip information unavailable: missing trip identifier"/);
	});
	it('does not display Trip info for walking or cycling connections', () => {
		for (const mode of ['WALK','BIKE']) expect(details({...leg,mode})).not.toContain('Trip info');
	});
	it('renders the National Rail operator and train number in the expanded connection', () => {
		const html = details({...leg,mode:'RAIL',chateau:'nationalrailuk',agencyName:'Grand Central',
			routeLongName:'London to York',tripShortName:'1A23'});
		expect(html).toContain('Grand Central');
		expect(html).toContain('1A23 · London to York');
	});
	it('shows the train number and operator logo in both journey previews and the summary, as well as the number in details', () => {
		const connection = {...leg,mode:'RAIL',chateau:'nationalrailuk',agencyId:'GW',
			agencyName:'Great Western Railway',routeLongName:'London to Bristol',tripShortName:'1A23'};
		const itinerary = {startTime:leg.startTime!,endTime:leg.endTime!,legs:[connection]};
		for (const summary of [false,true]) {
			const html = render(JourneyPreviewTimeline,{props:{itinerary,summary}}).body;
			expect(html).toContain('>1A23</span>');
			expect(html).toContain('/agencyicons/GreaterWesternRailway.svg');
			expect(html).toContain('Great Western Railway · 1A23');
		}
		const html = details(connection);
		expect(html).toContain('1A23 · London to Bristol');
		expect(html).toContain('Great Western Railway');
	});
	it.each([['LO','Windrush Line'],['XR','Elizabeth Line']])('omits the %s train number from summary and expanded details', (agencyId, routeLongName) => {
		const html = details({...leg,mode:'RAIL',chateau:'nationalrailuk',agencyId,
			routeLongName,tripShortName:'1A23'});
		expect(html).toContain(routeLongName);
		expect(html).not.toContain('1A23');
	});
	it('renders the London Overground line even when the short name is absent', () => {
		const html = details({...leg,mode:'RAIL',chateau:'nationalrailuk',agencyId:'LO',
			routeId:'LO-WINDRUSH',routeLongName:'Windrush Line',tripShortName:'1A23'});
		expect(html).toContain('Windrush Line');
	});
});

describe('realtime delay layout', () => {
	const realtimeLeg: EdelweissLeg = {
		...leg,
		ServiceDeparture: { TimetabledTime: leg.startTime, EstimatedTime: '2026-11-14T08:05:00Z' },
		ServiceArrival: { TimetabledTime: leg.endTime, EstimatedTime: leg.endTime },
		intermediateStops: [{
			name: 'Middle',
			departure: '2026-11-14T08:07:00Z',
			ServiceDeparture: {
				TimetabledTime: '2026-11-14T08:03:00Z',
				EstimatedTime: '2026-11-14T08:07:00Z'
			}
		}]
	};

	it('puts the departure delay at the right edge of the left summary group', () => {
		const html = render(JourneyPreviewTimeline, {
			props: { itinerary: { startTime: leg.startTime!, endTime: leg.endTime!, legs: [realtimeLeg] } }
		}).body;
		const departureGroup = html.match(/<div class="flex min-w-0 items-baseline justify-start[^"]*">([\s\S]*?)<\/div>/)?.[1] ?? '';
		expect(departureGroup).toMatch(/<time[^>]*>[\s\S]*?<\/time>[\s\S]*?data-testid="departure-delay"/);
		expect(departureGroup).toContain("+5'");
	});

	it('stacks departure, intermediate and arrival delays below right-aligned clock times', () => {
		const html = details(realtimeLeg, { 0: true });
		for (const kind of ['departure', 'intermediate', 'arrival']) {
			const stack = html.match(new RegExp('data-testid="' + kind + '-time-stack"[^>]*>([\\s\\S]*?)<\\/div>'))?.[1] ?? '';
			expect(stack).toMatch(/<time[^>]*>[\s\S]*?<\/time>[\s\S]*?<span/);
		}
		expect(html).toContain("+5'");
		expect(html).toContain("+4'");
		expect(html).toContain("+0'");
	});
});


describe('journey time and pearl alignment regressions', () => {
	it('anchors every transit clock row independently of its delay', () => {
		const realtime: EdelweissLeg = {
			...leg,
			ServiceDeparture: { TimetabledTime: leg.startTime, EstimatedTime: '2026-11-14T08:01:00Z' },
			ServiceArrival: { TimetabledTime: leg.endTime, EstimatedTime: leg.endTime },
			intermediateStops: [{ name: 'Middle', departure: '2026-11-14T08:06:00Z' }]
		};
		const html = details(realtime, { 0: true });
		for (const kind of ['departure', 'intermediate', 'arrival']) {
			expect(html).toMatch(new RegExp('class="connection-row clock-anchored">\\s*<div data-testid="' + kind + '-time-stack"'));
		}
	});

	it('keeps walking endpoints outside transit anchors, with only endpoints bold', () => {
		const trip = {
			startTime: '2026-11-14T08:00:00Z',
			endTime: '2026-11-14T09:00:00Z',
			legs: [
				{ mode: 'WALK', startTime: '2026-11-14T08:00:00Z', endTime: '2026-11-14T08:10:00Z' },
				{ ...leg, startTime: '2026-11-14T08:10:00Z', endTime: '2026-11-14T08:50:00Z' },
				{ mode: 'WALK', startTime: '2026-11-14T08:50:00Z', endTime: '2026-11-14T09:00:00Z' }
			]
		};
		const html = render(JourneyPreviewTimeline, { props: { itinerary: trip, summary: true } }).body;
		const clocks = [...html.matchAll(/<time datetime="([^"]+)" class="([^"]+)"/g)];
		expect(clocks.map(match => match[1])).toEqual([
			trip.startTime, trip.legs[1].startTime, trip.legs[1].endTime, trip.endTime
		]);
		expect(clocks.map(match => match[2].includes('font-bold'))).toEqual([true, false, false, true]);
	});
});


describe('routing localization', () => {
	it('renders French journey details without translating real place names', () => {
		locale.set('fr');
		const html = details({ ...leg, intermediateStops: [{ name: 'Middle' }] }, { 0: true });
		expect(html).toContain('Itinéraires');
		expect(html).toContain('Infos sur le trajet');
		expect(html).toContain('Arrêts : 1');
		expect(html).toContain('Middle');
		expect(html).not.toContain('Trip info');
	});
});
