// The public menu uses Brazil's local calendar, not the server's UTC date.
// This is a one-off seasonal treatment; all decoration ends January 7.
export type MenuHolidayTheme = 'christmas' | 'new-year' | null;

export function getMenuHolidayTheme(now = new Date()): MenuHolidayTheme {
    const localDate = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(now);
    const part = (type: string) => Number(localDate.find(p => p.type === type)?.value);
    const date = part('year') * 10000 + part('month') * 100 + part('day');
    if (date >= 20261201 && date <= 20261230) return 'christmas';
    if (date >= 20261231 && date <= 20270106) return 'new-year';
    return null;
}
