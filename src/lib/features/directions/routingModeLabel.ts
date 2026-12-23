import { transitIcon } from './edelweiss';

/** Translate fallback mode names, never operator or route names supplied by the feed. */
export function routingModeLabel(mode: string, translate: (key: string) => string): string {
	const normalized = mode.toUpperCase();
	if (normalized === 'WALK') return translate('routing_walk');
	if (normalized === 'BIKE') return translate('routing_cycle');
	if (normalized === 'COACH') return translate('routing_mode_coach');
	if (normalized === 'FUNICULAR' || normalized === 'RACK_RAILWAY') return translate('routing_mode_funicular');
	if (normalized === 'AERIAL_TRAMWAY' || normalized === 'GONDOLA' || normalized === 'CABLE_CAR') return translate('routing_mode_aerial');
	if (normalized === 'BOAT') return translate('routing_mode_boat');
	const icon = transitIcon(mode);
	return icon ? translate('routing_mode_' + (icon === 'ferry' ? 'boat' : icon)) : mode;
}
