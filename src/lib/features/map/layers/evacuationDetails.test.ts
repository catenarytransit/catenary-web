import { describe, expect, it } from 'vitest';
import { evacuationDetails, evacuationLabelSources } from './evacuationDetails';

describe('evacuation label details', () => {
	it('uses the original statewide feed fields and formats ArcGIS timestamps', () => {
		const result = evacuationDetails('evacuation_ca_fire', {
			STATUS: 'Evacuation Order', ZONE_ID: 'US-CA-XTU-PVL-E036',
			COUNTY: 'TULARE', NOTES: 'Flooding', EDIT_DATE: 1695249188000,
			PUBLIC_INFO: null, SHAPE__Area: 123
		});
		expect(result.status).toBe('Evacuation Order');
		expect(result.tone).toBe('order');
		expect(result.fields).toContainEqual({ label: 'Notes', value: 'Flooding' });
		expect(result.fields.find(field => field.label === 'Zone last edited')?.value).toMatch(/2023-09-20 .* UTC/);
		expect(result.fields.some(field => field.label === 'Public information' || field.label === 'SHAPE__Area')).toBe(false);
	});

	it('preserves advisory status, source reason, boundaries and original zone link', () => {
		const result = evacuationDetails('ca_evacuations_fire_evac', {
			zone_status: 'Advisory', zone_id: 'KRN-722-B', zone_status_reason: 'Soil instability',
			north_of: 'Cane Peak Court', original_source_url: 'https://protect.genasys.com/zones/US-CA-XKE-KRN-722-B'
		});
		expect(result.status).toBe('Advisory');
		expect(result.tone).toBe('neutral');
		expect(result.fields).toContainEqual({ label: 'Reason', value: 'Soil instability' });
		expect(result.fields).toContainEqual({ label: 'North of', value: 'Cane Peak Court' });
		expect(result.url).toBe('https://protect.genasys.com/zones/US-CA-XKE-KRN-722-B');
	});

	it('normalizes documented LA and manual statuses without inventing details', () => {
		expect(evacuationDetails('los_angeles_city_fire_evac', { Label: 'Mandatory' }).status).toBe('Evacuation Order');
		expect(evacuationDetails('fire_evac_manual', { status: 'set' }).tone).toBe('warning');
		expect(evacuationDetails('fire_evac_manual', {}).status).toBe('Evacuation status unavailable');
		expect(evacuationDetails('evacuation_ca_fire', { STATUS: 'Evacuation/Advisory Lifted' }).tone).toBe('lifted');
	});

	it('rejects unsafe links and falls back to a valid provider link', () => {
		expect(evacuationDetails('ca_evacuations_fire_evac', { url: 'javascript:alert(1)' }).url).toBeNull();
		expect(evacuationDetails('ca_evacuations_fire_evac', {
			original_source_url: 'http://example.com', url: 'https://example.com/zone'
		}).url).toBe('https://example.com/zone');
	});

	it('only registers evacuation text layers, not area fills', () => {
		expect(Object.keys(evacuationLabelSources)).toHaveLength(4);
		expect(Object.keys(evacuationLabelSources).every(id => id.endsWith('_txt'))).toBe(true);
	});
});
