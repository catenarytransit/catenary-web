import { describe, expect, it } from 'vitest';
import { isRamondaServerMessage } from './ramonda';

describe('Ramonda tracking protocol', () => {
    it('accepts explicit vehicle removal without a position', () => {
        expect(isRamondaServerMessage({
            type: 'update_vehicle', chateau: 'x',
            query: { Vehicle: { vehicle_id: 'bus', gtfs_rt_id: null } },
            vehicles: []
        })).toBe(true);
    });

    it('accepts vehicle assignment changes', () => {
        expect(isRamondaServerMessage({
            type: 'vehicle_trip_changed', chateau: 'x',
            query: { Vehicle: { vehicle_id: 'bus', gtfs_rt_id: 'entity' } },
            vehicles: [{ entity_id: 'entity', position: { trip: { trip_id: 'T' } } }]
        })).toBe(true);
    });

    it('requires a full subscription identity for arrival updates', () => {
        expect(isRamondaServerMessage({ type: 'update_trip', data: { stoptimes: [] } })).toBe(false);
        expect(isRamondaServerMessage({
            type: 'update_trip', subscription: { chateau: 'x', trip_id: 'T', start_date: '20261221' },
            data: { stoptimes: [] }
        })).toBe(true);
    });
});
