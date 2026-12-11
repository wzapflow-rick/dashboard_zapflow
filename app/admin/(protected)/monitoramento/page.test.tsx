import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import MonitoramentoPage from './page';
import { getCronRunHistory, getCronStatuses, triggerCron } from '@/app/actions/cron-monitoring';

jest.mock('@/app/actions/cron-monitoring', () => ({
    getCronStatuses: jest.fn(),
    getCronRunHistory: jest.fn(),
    triggerCron: jest.fn(),
}));
jest.mock('@/components/ui/morphing-infinity', () => ({ MorphingInfinity: () => null }));

const job = {
    jobName: 'evolution-watchdog', label: 'Monitor do WhatsApp', description: '', path: '/api/cron/evolution-watchdog',
    expectedIntervalMinutes: 10, overdueAfterMinutes: 30,
};
const billingJob = {
    jobName: 'billing-reminder', label: 'Lembrete de Renovação', description: '', path: '/api/cron/billing-reminder',
    expectedIntervalMinutes: 24 * 60, overdueAfterMinutes: 26 * 60,
};
const checkedAt = Date.parse('2026-12-10T15:00:00Z');

function runAtAge(jobName: string, ageMinutes: number, status = 'success') {
    return { ...latest, job_name: jobName, status, created_at: new Date(checkedAt - ageMinutes * 60_000).toISOString() };
}
const latest = {
    job_name: job.jobName, status: 'error', summary: { webhook_falhou: 2 },
    duration_ms: 100, created_at: new Date().toISOString(),
};

beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(getCronStatuses).mockResolvedValue([{ ...job, lastRun: null, lastScheduledRun: null }]);
    jest.mocked(getCronRunHistory).mockResolvedValue([]);
});

it('refreshes the card and expanded history while keeping partial-failure feedback visible', async () => {
    jest.mocked(triggerCron).mockResolvedValue({
        success: false, refreshMonitoring: true, error: 'O monitor terminou com falhas.',
    });
    jest.mocked(getCronStatuses)
        .mockResolvedValueOnce([{ ...job, lastRun: null, lastScheduledRun: null }])
        .mockResolvedValueOnce([{ ...job, lastRun: latest, lastScheduledRun: null }]);
    jest.mocked(getCronRunHistory)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([latest]);
    render(<MonitoramentoPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Histórico recente' }));
    await screen.findByText('Nenhuma execução registrada ainda.');
    fireEvent.click(screen.getByRole('button', { name: 'Executar agora' }));

    expect(await screen.findByText(/Execução com falha/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText('webhook_falhou:')).toHaveLength(2));
    expect(within(screen.getByRole('alert')).getByText('Erro: O monitor terminou com falhas.')).toBeInTheDocument();
    expect(screen.queryByText('Disparado com sucesso.')).not.toBeInTheDocument();
    expect(triggerCron).toHaveBeenCalledTimes(1);
});

it.each([
    [1, '1 loja ficou sem checagem completa.'],
    [3, '3 lojas ficaram sem checagem completa.'],
])('shows pending count %i immediately and refreshes monitoring', async (pendingStores, message) => {
    jest.mocked(triggerCron).mockResolvedValue({ success: false, pendingStores, refreshMonitoring: true });
    render(<MonitoramentoPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Executar agora' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(`Checagem incompleta: ${message}`);
    expect(screen.queryByText('Disparado com sucesso.')).not.toBeInTheDocument();
    expect(getCronStatuses).toHaveBeenCalledTimes(2);
    expect(getCronRunHistory).toHaveBeenCalledWith(job.jobName);
    expect(triggerCron).toHaveBeenCalledTimes(1);
});

it('does not reload after a rejection before dispatch', async () => {
    jest.mocked(triggerCron).mockResolvedValue({ success: false, error: 'Nao autorizado' });
    render(<MonitoramentoPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Executar agora' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nao autorizado');
    expect(getCronStatuses).toHaveBeenCalledTimes(1);
    expect(getCronRunHistory).not.toHaveBeenCalled();
});

it('refreshes a previously closed history before it is opened again', async () => {
    jest.mocked(triggerCron).mockResolvedValue({ success: true });
    jest.mocked(getCronRunHistory)
        .mockResolvedValueOnce([{ ...latest, summary: { ok: 1 } }])
        .mockResolvedValueOnce([latest]);
    render(<MonitoramentoPage />);
    const history = await screen.findByRole('button', { name: 'Histórico recente' });
    fireEvent.click(history);
    await screen.findByText('ok:');
    fireEvent.click(history);
    fireEvent.click(screen.getByRole('button', { name: 'Executar agora' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Executar agora' })).toBeEnabled());
    fireEvent.click(history);
    expect(await screen.findByText('webhook_falhou:')).toBeInTheDocument();
    expect(screen.queryByText('ok:')).not.toBeInTheDocument();
});

it('uses the 30-minute threshold only for the monitor and leaves billing on the daily cadence', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(checkedAt);
    try {
        jest.mocked(getCronStatuses).mockResolvedValue([
            { ...job, lastRun: null, lastScheduledRun: runAtAge(job.jobName, 30) },
            { ...billingJob, lastRun: null, lastScheduledRun: runAtAge(billingJob.jobName, 30) },
        ]);
        render(<MonitoramentoPage />);
        expect(await screen.findByText(/Frequência esperada: a cada 10 min/)).toHaveTextContent('Atraso a partir de 30 min');
        expect(screen.getByText(/Frequência esperada: a cada 24 h/)).toHaveTextContent('Atraso a partir de 26 h');
        expect(screen.getAllByText('Atrasado')).toHaveLength(2); // Card do monitor e legenda.
        expect(screen.getAllByText('Operando')).toHaveLength(1);
    } finally {
        clock.mockRestore();
    }
});

it('keeps billing operating just before 26 hours and flags it at the boundary', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(checkedAt);
    try {
        jest.mocked(getCronStatuses).mockResolvedValue([
            { ...billingJob, lastRun: null, lastScheduledRun: runAtAge(billingJob.jobName, 26 * 60 - 1) },
            { ...billingJob, jobName: 'check-payments', lastRun: null, lastScheduledRun: runAtAge('check-payments', 26 * 60) },
        ]);
        render(<MonitoramentoPage />);
        expect(await screen.findByText('Operando')).toBeInTheDocument();
        expect(screen.getAllByText('Atrasado')).toHaveLength(2);
    } finally {
        clock.mockRestore();
    }
});

it('reflects the passage of time while the panel is open, without requesting another run', async () => {
    jest.useFakeTimers({ now: checkedAt });
    try {
        jest.mocked(getCronStatuses).mockResolvedValue([{ ...job, lastRun: null, lastScheduledRun: runAtAge(job.jobName, 29) }]);
        render(<MonitoramentoPage />);
        expect(await screen.findByText('Operando')).toBeInTheDocument();
        act(() => jest.advanceTimersByTime(60_000));
        expect(screen.getAllByText('Atrasado')).toHaveLength(2);
        expect(getCronStatuses).toHaveBeenCalledTimes(1);
        expect(triggerCron).not.toHaveBeenCalled();
    } finally {
        jest.useRealTimers();
    }
});

it('shows both the failure and the delay when the last run failed long ago', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(checkedAt);
    try {
        jest.mocked(getCronStatuses).mockResolvedValue([{ ...job, lastRun: null, lastScheduledRun: runAtAge(job.jobName, 31, 'error') }]);
        render(<MonitoramentoPage />);
        expect(await screen.findByText('Falhou e está atrasado')).toBeInTheDocument();
    } finally {
        clock.mockRestore();
    }
});

it('a fresh manual run does not clear the automatic delay warning', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(checkedAt);
    try {
        const lastRun = { ...runAtAge(job.jobName, 1), summary: { trigger_origin: 'manual', ok: 1 } };
        const lastScheduledRun = { ...runAtAge(job.jobName, 40), summary: { trigger_origin: 'scheduled' } };
        jest.mocked(getCronStatuses).mockResolvedValue([{ ...job, lastRun, lastScheduledRun }]);
        jest.mocked(getCronRunHistory).mockResolvedValue([lastRun, lastScheduledRun]);
        render(<MonitoramentoPage />);
        expect(await screen.findByText(/Manual · Execução sem falha registrada/)).toBeInTheDocument();
        expect(screen.getAllByText('Atrasado')).toHaveLength(2);
        fireEvent.click(screen.getByRole('button', { name: 'Histórico recente' }));
        expect(await screen.findByText('Agendada')).toBeInTheDocument();
        expect(screen.getByText('Manual')).toBeInTheDocument();
        expect(screen.queryByText('trigger_origin:')).not.toBeInTheDocument();
    } finally {
        clock.mockRestore();
    }
});

it('does not infer automatic activity for a run with unknown origin', async () => {
    jest.mocked(getCronStatuses).mockResolvedValue([{ ...job, lastRun: latest, lastScheduledRun: null }]);
    render(<MonitoramentoPage />);
    expect(await screen.findByText('Sem execução automática identificada')).toBeInTheDocument();
    expect(screen.getByText(/Origem não identificada · Execução com falha/)).toBeInTheDocument();
    expect(screen.queryByText('Operando')).not.toBeInTheDocument();
});

it('shows an unavailable status query instead of claiming the jobs have never run', async () => {
    jest.mocked(getCronStatuses).mockRejectedValueOnce(new Error('private database error'));
    render(<MonitoramentoPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível consultar o status das rotinas.');
    expect(screen.queryByText('Sem execução automática identificada')).not.toBeInTheDocument();
    expect(screen.queryByText(/private database error/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar' }));
    expect(await screen.findByText('Sem execução automática identificada')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('keeps the last known statuses on screen when an update fails', async () => {
    jest.mocked(getCronStatuses)
        .mockResolvedValueOnce([{ ...job, lastRun: latest, lastScheduledRun: latest }])
        .mockRejectedValueOnce(new Error('read failed'));
    render(<MonitoramentoPage />);

    expect(await screen.findByText('webhook_falhou:')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Exibindo os últimos dados disponíveis.');
    expect(screen.getByText('webhook_falhou:')).toBeInTheDocument();
});

it('does not show empty history for a failed read and retries on request', async () => {
    jest.mocked(getCronRunHistory).mockRejectedValueOnce(new Error('read failed'));
    render(<MonitoramentoPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Histórico recente' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível consultar o histórico.');
    expect(screen.queryByText('Nenhuma execução registrada ainda.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar carregar o histórico novamente' }));
    expect(await screen.findByText('Nenhuma execução registrada ainda.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('keeps the previous history available when a later read fails', async () => {
    jest.mocked(triggerCron).mockResolvedValue({ success: true });
    jest.mocked(getCronRunHistory)
        .mockResolvedValueOnce([latest])
        .mockRejectedValueOnce(new Error('read failed'));
    render(<MonitoramentoPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Histórico recente' }));
    expect(await screen.findByText('webhook_falhou:')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Executar agora' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Exibindo os últimos dados disponíveis.');
    expect(screen.getByText('webhook_falhou:')).toBeInTheDocument();
    expect(screen.queryByText('Nenhuma execução registrada ainda.')).not.toBeInTheDocument();
});

it('shows the status of Discord alerts separately in the monitor summary', async () => {
    const withAlerts = { ...latest, summary: { alerta_discord_aceito: 1, alerta_discord_nao_confirmado: 2 } };
    jest.mocked(getCronStatuses).mockResolvedValue([{ ...job, lastRun: withAlerts, lastScheduledRun: withAlerts }]);
    render(<MonitoramentoPage />);

    expect(await screen.findByText('Alertas aceitos pelo Discord:')).toBeInTheDocument();
    const unconfirmed = screen.getByText('Alertas não confirmados pelo Discord:');
    expect(unconfirmed.parentElement).toHaveTextContent('2');
});

it('shows when the monitor finished without checking every store', async () => {
    const partial = { ...latest, summary: { lojas_sem_checagem_completa: 3 } };
    jest.mocked(getCronStatuses).mockResolvedValue([{ ...job, lastRun: partial, lastScheduledRun: partial }]);
    render(<MonitoramentoPage />);
    const pending = await screen.findByText('Lojas com checagem incompleta:');
    expect(pending.parentElement).toHaveTextContent('3');
});
