import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { addMessages, init } from 'svelte-i18n';
import en from '../locales/en.json';

addMessages('en', en);
init({ fallbackLocale: 'en', initialLocale: 'en' });
import { readFileSync } from 'node:fs';
import JourneyRouteBadge from './JourneyRouteBadge.svelte';
import { itinerarySegments } from '$lib/features/directions/edelweiss';

describe('journey route symbols', () => {
	it.each(['A', 'B', 'C', 'D', 'E', 'K'])('renders the bundled LA Metro %s symbol from API long names', (line) => {
		const [segment] = itinerarySegments({startTime:'', endTime:'', legs:[{
			mode:'TRAM', routeShortName:null, routeLongName:`Metro ${line} Line`
		}]});
		const { body } = render(JourneyRouteBadge, { props: { segment } });
		const path = `/lametro/LACMTA_Circle_${line}_Line.svg`;
		expect(body).toContain(`src="${path}"`);
		expect(body).toContain(`alt="LA Metro ${line} Line"`);
		expect(readFileSync(`static${path}`, 'utf8')).toContain('<svg');
	});
	it.each([
		['GW', 'Great Western Railway', 'GreaterWesternRailway.svg'],
		['SW', 'South Western Railway', 'SouthWesternRailway.svg'],
		['SN', 'Southern', 'SouthernIcon.svg'],
		['CC', 'c2c', 'c2c_logo.svg'],
		['TL', 'Thameslink', 'ThamesLink.svg']
	])('renders the number with the bundled %s operator logo in the compact card', (agencyId, agencyName, icon) => {
		const [segment] = itinerarySegments({startTime:'', endTime:'', legs:[{
			mode:'RAIL', chateau:'nationalrailuk', agencyId, agencyName, tripShortName:'1A23'
		}]});
		const { body } = render(JourneyRouteBadge, { props: { segment, compact: true } });
		expect(body).toContain('>1A23</span>');
		const path = `/agencyicons/${icon}`;
		expect(body).toContain(`src="${path}"`);
		expect(body).toContain(`alt="${agencyName}"`);
		expect(readFileSync(`static${path}`, 'utf8')).toContain('<svg');
		if (agencyId === 'GW') expect(body).toContain('GreaterWesternRailwayBrighter.svg');
	});
	it('shows the train number and operator text when a logo is unavailable', () => {
		const [segment] = itinerarySegments({startTime:'', endTime:'', legs:[{
			mode:'RAIL', chateau:'nationalrailuk', agencyId:'GR', agencyName:'London North Eastern Railway', tripShortName:'1A23'
		}]});
		const { body } = render(JourneyRouteBadge, { props: { segment, compact: true } });
		expect(body).toContain('>1A23</span>');
		expect(body).toContain('>London North Eastern Railway</span>');
		expect(body).not.toContain('/agencyicons/');
	});
	it.each([
		['LO', 'Windrush Line'], ['XR', 'Elizabeth Line'], ['ME', 'Wirral Line'],
		['TW', 'Tyne and Wear Metro'], ['HX', 'Heathrow Express']
	])('shows the %s urban route and suppresses individual train numbers', (agencyId, routeLongName) => {
		const [segment] = itinerarySegments({startTime:'', endTime:'', legs:[{
			mode:'RAIL', chateau:'nationalrailuk', agencyId, routeLongName, tripShortName:'1A23'
		}]});
		const { body } = render(JourneyRouteBadge, { props: { segment, compact: true } });
		expect(body).toContain(segment.routeName);
		expect(body).not.toContain('1A23');
		expect(segment.nationalRailTrainNumber).toBeNull();
	});
	it.each([['LO', 'London Overground'], ['XR', 'Elizabeth Line']])(
		'does not leak a train number when %s has no route names', (agencyId, operator) => {
			const [segment] = itinerarySegments({startTime:'', endTime:'', legs:[{
				mode:'RAIL', chateau:'nationalrailuk', agencyId, tripShortName:'1A23'
			}]});
			expect(segment.routeName).toBe(operator);
			expect(render(JourneyRouteBadge, {props:{segment,compact:true}}).body).not.toContain('1A23');
		}
	);

});
