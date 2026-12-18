import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { getAgencyInfo, getAgencyIconUrl } from './national_rail_utils';

describe('Great Northern agency logo', () => {
	it('resolves by agency ID and operator name', () => {
		const info = { name: 'Great Northern', icon: 'GN-logo.svg' };
		expect(getAgencyInfo('GN')).toEqual(info);
		expect(getAgencyInfo(null, ' Great Northern ')).toEqual(info);
		expect(getAgencyIconUrl('GN')).toBe('https://maps.catenarymaps.org/agencyicons/GN-logo.svg');
		expect(readFileSync('static/agencyicons/GN-logo.svg', 'utf8')).toContain('<svg');
	});
});
