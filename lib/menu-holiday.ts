// The public menu uses Brazil's local calendar, not the server's UTC date.
// One-off holiday treatment for this season: automatically ends January 7.
export function isMenuHolidaySeason(now = new Date()): boolean {
    const localDate = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(now);
    const part = (type: string) => Number(localDate.find(p => p.type === type)?.value);
    const date = part('year') * 10000 + part('month') * 100 + part('day');
    return date >= 20261201 && date <= 20270106;
}
