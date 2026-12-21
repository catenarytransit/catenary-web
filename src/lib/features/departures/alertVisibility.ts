import type { AspenTimeRange } from '$lib/types/backend/common';

const ALERT_LOOKAHEAD_SECONDS = 24 * 60 * 60;

/** Show a departure warning if any active period overlaps the next 24 hours. */
export function isDepartureAlertVisible(
	alert: { active_period?: AspenTimeRange[] | null },
	nowSeconds: number
): boolean {
	const periods = alert.active_period;
	if (!periods?.length) return true;

	return periods.some(
		(period) =>
			(period.end == null || period.end > nowSeconds) &&
			(period.start == null || period.start <= nowSeconds + ALERT_LOOKAHEAD_SECONDS)
	);
}
