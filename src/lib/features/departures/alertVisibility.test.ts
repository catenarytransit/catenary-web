import { describe, expect, it } from 'vitest';
import { isDepartureAlertVisible } from './alertVisibility';

describe('isDepartureAlertVisible', () => {
	const now = 1_800_000_000;
	const day = 24 * 60 * 60;

	it('shows current alerts and alerts starting within 24 hours', () => {
		expect(isDepartureAlertVisible({ active_period: [{ start: now - 60, end: now + 60 }] }, now)).toBe(true);
		expect(isDepartureAlertVisible({ active_period: [{ start: now + day, end: null }] }, now)).toBe(true);
	});

	it('hides expired alerts and alerts starting more than 24 hours away', () => {
		expect(isDepartureAlertVisible({ active_period: [{ start: null, end: now - 1 }] }, now)).toBe(false);
		expect(isDepartureAlertVisible({ active_period: [{ start: null, end: now }] }, now)).toBe(false);
		expect(isDepartureAlertVisible({ active_period: [{ start: now + day + 1, end: null }] }, now)).toBe(false);
	});

	it('keeps indefinite alerts visible', () => {
		expect(isDepartureAlertVisible({}, now)).toBe(true);
		expect(isDepartureAlertVisible({ active_period: [] }, now)).toBe(true);
		expect(isDepartureAlertVisible({ active_period: [{ start: null, end: null }] }, now)).toBe(true);
	});

	it('checks all active periods and updates as time advances', () => {
		const alert = { active_period: [
			{ start: null, end: now - 1 },
			{ start: now + day + 1, end: now + day + 60 }
		] };
		expect(isDepartureAlertVisible(alert, now)).toBe(false);
		expect(isDepartureAlertVisible(alert, now + 1)).toBe(true);
		expect(isDepartureAlertVisible(alert, now + day + 60)).toBe(false);
	});
});
