// Source schemas are maintained by catenarytransit/fire-bounds-cache.
export const evacuationLabelSources = {
	evacuation_ca_fire_txt: 'evacuation_ca_fire',
	los_angeles_city_fire_evac_txt: 'los_angeles_city_fire_evac',
	ca_evacuations_fire_evac_txt: 'ca_evacuations_fire_evac',
	fire_evac_manual_txt: 'fire_evac_manual'
} as const;

export type EvacuationSource = (typeof evacuationLabelSources)[keyof typeof evacuationLabelSources];

export interface EvacuationDetails {
	status: string;
	source: string;
	tone: 'order' | 'warning' | 'lifted' | 'neutral';
	fields: { label: string; value: string }[];
	url: string | null;
}

function text(value: unknown): string | null {
	if (typeof value === 'string') return value.trim() || null;
	if (typeof value === 'number' && Number.isFinite(value)) return String(value);
	return null;
}

function timestamp(value: unknown): string | null {
	if (value == null || value === '') return null;
	const raw = text(value);
	if (!raw) return null;
	const date = new Date(/^\d{13}$/.test(raw) ? Number(raw) : raw);
	return Number.isNaN(date.getTime()) ? null : date.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
}

function httpsUrl(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	try {
		const url = new URL(value);
		return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
	} catch {
		return null;
	}
}

export function evacuationDetails(
	source: EvacuationSource,
	properties: Record<string, unknown>
): EvacuationDetails {
	const p = properties;
	const fields: EvacuationDetails['fields'] = [];
	function add(label: string, value: unknown) {
		const formatted = text(value);
		if (formatted !== null) fields.push({ label, value: formatted });
	}

	let status: string | null = null;
	let sourceName: string;
	let url: string | null = null;
	switch (source) {
		case 'evacuation_ca_fire':
			sourceName = 'California statewide evacuations (CA_EVACUATIONS_PROD)';
			status = text(p.STATUS);
			add('Zone', p.ZONE_NAME);
			add('Zone ID', p.ZONE_ID);
			add('County', p.COUNTY);
			add('City', p.CITY);
			add('Event type', p.EVENT_TYPE);
			add('Critical information', p.CRITICAL_INFO);
			add('Public information', p.PUBLIC_INFO);
			add('Notes', p.NOTES);
			add('Zone last edited', timestamp(p.EDIT_DATE));
			add('Statewide last updated', timestamp(p.STATEWIDE_LAST_UPDATED));
			break;
		case 'ca_evacuations_fire_evac':
			sourceName = 'California combined statewide evacuation feed';
			status = text(p.zone_status);
			add('Zone ID', p.zone_id);
			add('Area', p.known_as);
			add('Community', p.community);
			add('County', p.county_name);
			add('City code', p.city_abbr);
			add('Reason', p.zone_status_reason);
			add('Location description', p.location_description);
			add('North of', p.north_of);
			add('East of', p.east_of);
			add('South of', p.south_of);
			add('West of', p.west_of);
			add('Last updated', timestamp(p.last_updated));
			add('Data provider', p.data_source_name);
			url = httpsUrl(p.original_source_url) ?? httpsUrl(p.url);
			break;
		case 'los_angeles_city_fire_evac':
			sourceName = 'City of Los Angeles evacuation areas';
			status = p.Label === 'Mandatory' ? 'Evacuation Order' :
				p.Label === 'Warning' ? 'Evacuation Warning' : text(p.Label);
			break;
		case 'fire_evac_manual':
			sourceName = 'Catenary manually maintained evacuation areas';
			status = p.status === 'go' ? 'Evacuation Order' :
				p.status === 'set' ? 'Evacuation Warning' : text(p.status);
			add('Area', p.name);
			add('Notes', p.notes);
			break;
	}
	const tone = status === 'Evacuation Order' ? 'order' :
		status === 'Evacuation Warning' ? 'warning' :
		status === 'Evacuation/Advisory Lifted' ? 'lifted' : 'neutral';

	return { status: status ?? 'Evacuation status unavailable', source: sourceName, tone, fields, url };
}
