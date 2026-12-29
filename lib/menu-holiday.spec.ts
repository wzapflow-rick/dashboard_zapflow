import { isMenuHolidaySeason } from './menu-holiday';

describe('menu holiday season (São Paulo)', () => {
    test.each([
        ['2026-12-01T02:59:59Z', false],
        ['2026-12-01T03:00:00Z', true],
        ['2026-12-29T14:00:00Z', true],
        ['2027-01-07T02:59:59Z', true],
        ['2027-01-07T03:00:00Z', false],
        ['2027-12-25T16:00:00Z', false],
    ])('%s -> %s', (iso, expected) => {
        expect(isMenuHolidaySeason(new Date(iso))).toBe(expected);
    });
});
