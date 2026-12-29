import { getMenuHolidayTheme } from './menu-holiday';

describe('menu holiday theme (São Paulo)', () => {
    test.each([
        ['2026-12-01T02:59:59Z', null],
        ['2026-12-01T03:00:00Z', 'christmas'],
        ['2026-12-29T14:00:00Z', 'christmas'],
        ['2026-12-31T02:59:59Z', 'christmas'],
        ['2026-12-31T03:00:00Z', 'new-year'],
        ['2027-01-01T03:00:00Z', 'new-year'],
        ['2027-01-07T02:59:59Z', 'new-year'],
        ['2027-01-07T03:00:00Z', null],
        ['2027-12-25T16:00:00Z', null],
    ])('%s -> %s', (iso, expected) => {
        expect(getMenuHolidayTheme(new Date(iso))).toBe(expected);
    });
});
