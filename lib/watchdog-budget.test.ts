import { nextScanCursor, rotateScanOrder } from './watchdog-budget';

const stores = [{ id: 1 }, { id: 3 }, { id: 5 }];

it('chooses the next eligible store if the remembered one was removed', () => {
    expect(rotateScanOrder(stores, 0, 4).map(({ id }) => id)).toEqual([5, 1, 3]);
    expect(rotateScanOrder(stores, 0, 6)).toEqual(stores);
});

it('preserves the first pending store after progress but does not starve others after zero progress', () => {
    expect(nextScanCursor(stores, 2)).toBe(5);
    expect(nextScanCursor(stores, 0)).toBe(3);
    expect(nextScanCursor(stores, 3)).toBeNull();
});
