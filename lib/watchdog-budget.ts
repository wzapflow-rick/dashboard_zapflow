export class ScanBudgetEnded extends Error {}

export function waitAtMost<T>(ms: number, work: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new ScanBudgetEnded()), ms);
        Promise.resolve().then(work).then(
            (result) => { clearTimeout(timer); resolve(result); },
            (error) => { clearTimeout(timer); reject(error); },
        );
    });
}

export function createScanBudget(startedAt: number, limitMs: number, mutationMarginMs: number) {
    function remainingMs() {
        const remaining = startedAt + limitMs - Date.now();
        if (remaining <= 0) throw new ScanBudgetEnded();
        return remaining;
    }
    return {
        remainingMs,
        beforeMutation() {
            if (remainingMs() < mutationMarginMs) throw new ScanBudgetEnded();
        },
        async wait<T>(work: () => Promise<T>) {
            return waitAtMost(remainingMs(), () => {
                remainingMs();
                return work();
            });
        },
        async settle(ms: number) {
            await new Promise((resolve) => setTimeout(resolve, Math.min(ms, remainingMs())));
            remainingMs();
        },
    };
}

/** A entrada vem ordenada por ID. Se a loja pendente saiu da lista, começa pela próxima. */
export function rotateScanOrder<T extends { id: number }>(rows: T[], startedAt: number, resumeId: number | null = null): T[] {
    if (rows.length < 2) return rows;
    const start = resumeId === null
        ? Math.floor(startedAt / (10 * 60_000)) % rows.length
        : Math.max(0, rows.findIndex(({ id }) => id >= resumeId));
    return rows.slice(start).concat(rows.slice(0, start));
}

export function nextScanCursor<T extends { id: number }>(rows: T[], completed: number): number | null {
    if (completed >= rows.length) return null;
    // Se a primeira loja já consumiu todo o orçamento, não bloqueia as demais.
    const id = Number(rows[completed === 0 && rows.length > 1 ? 1 : completed].id);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}
