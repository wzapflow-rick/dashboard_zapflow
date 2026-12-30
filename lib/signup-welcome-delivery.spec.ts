/** @jest-environment node */
import { pg } from './postgres';
import { sendSignupWelcome } from './signup-welcome-delivery';
jest.mock('./postgres', () => ({ pg: { raw: jest.fn() } }));

const raw = jest.mocked(pg.raw);
const fetchMock = jest.mocked(global.fetch);
const phone = '+55 (11) 98765-4321';
const jid = '551187654321@s.whatsapp.net';
const exactJid = '5511987654321@s.whatsapp.net';
const msg = 'welcome QA private@example.invalid';
const previousKey = process.env.EVOLUTION_API_KEY;
const previousUrl = process.env.EVOLUTION_API_URL;
const send = () => sendSignupWelcome(71, 'trial', phone, msg);
const http = (data: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => data }) as Response;
const preflight = (confirmed = exactJid) => {
    fetchMock.mockResolvedValueOnce(http({ instance: { state: 'open' } }))
        .mockResolvedValueOnce(http([{ exists: true, jid: confirmed }]));
};
beforeEach(() => {
    jest.resetAllMocks();
    raw.mockResolvedValueOnce([{ empresa_id: 71 }]).mockResolvedValue([]);
    process.env.EVOLUTION_API_KEY = 'fake-qa-key';
    process.env.EVOLUTION_API_URL = 'https://evo.example.invalid';
    jest.spyOn(console, 'info').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
    jest.restoreAllMocks();
    if (previousKey === undefined) delete process.env.EVOLUTION_API_KEY; else process.env.EVOLUTION_API_KEY = previousKey;
    if (previousUrl === undefined) delete process.env.EVOLUTION_API_URL; else process.env.EVOLUTION_API_URL = previousUrl;
});

test('só envia para o JID canônico confirmado e registra aceitação sem dados privados', async () => {
    preflight(jid);
    fetchMock.mockResolvedValueOnce(http({ key: { id: 'qa', fromMe: true, remoteJid: jid } }, 201));
    expect(await send()).toEqual({ status: 'accepted', reason: 'provider_accepted', httpStatus: 201 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2][0]).toBe('https://evo.example.invalid/message/sendText/zapflow_ativacao');
    expect(JSON.parse(fetchMock.mock.calls[2][1]?.body as string)).toMatchObject({ number: jid, text: msg });
    expect(raw.mock.calls.at(-1)?.[1]).toEqual([71, 'accepted', 'provider_accepted', 201]);
    const logs = JSON.stringify([jest.mocked(console.info).mock.calls, raw.mock.calls]);
    for (const secret of [phone, jid, msg, 'fake-qa-key']) expect(logs).not.toContain(secret);
});
test('número inválido não consulta nem envia', async () => {
    expect(await sendSignupWelcome(71, 'trial', '+1 invalid', msg)).toMatchObject({ status: 'failed', reason: 'invalid_number' });
    expect(fetchMock).not.toHaveBeenCalled();
});
test('instância desconectada não consulta número nem envia', async () => {
    fetchMock.mockResolvedValueOnce(http({ state: 'close' }));
    expect(await send()).toMatchObject({ status: 'failed', reason: 'instance_not_connected' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
});
test('JID de outro número jamais é utilizado', async () => {
    preflight('5511998765432@s.whatsapp.net');
    expect(await send()).toMatchObject({ status: 'failed', reason: 'number_not_verified' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
});
test('número não cadastrado não envia', async () => {
    fetchMock.mockResolvedValueOnce(http({ state: 'open' })).mockResolvedValueOnce(http([{ exists: false, jid: exactJid }]));
    expect(await send()).toMatchObject({ status: 'failed', reason: 'number_not_verified' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
});
test('HTTP 400 mantém status e não grava resposta privada nem repete', async () => {
    preflight();
    fetchMock.mockResolvedValueOnce(http({ message: 'private response ' + phone }, 400));
    expect(await send()).toEqual({ status: 'failed', reason: 'provider_rejected', httpStatus: 400 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(raw.mock.calls.at(-1)?.[1]).toEqual([71, 'failed', 'provider_rejected', 400]);
    expect(JSON.stringify(jest.mocked(console.info).mock.calls)).not.toContain(phone);
});
test.each([502, 503, 200])('resposta ambígua %s não repete o envio', async (status) => {
    preflight();
    fetchMock.mockResolvedValueOnce(http({}, status));
    expect(await send()).toMatchObject({ status: 'uncertain' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
});
test('erro de rede após iniciar envio fica incerto e não repete', async () => {
    preflight();
    fetchMock.mockRejectedValueOnce(new Error('private provider payload'));
    expect(await send()).toMatchObject({ status: 'uncertain', reason: 'send_outcome_unknown' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
});
test('a mesma empresa já reivindicada não recebe uma segunda tentativa', async () => {
    raw.mockReset().mockResolvedValueOnce([]);
    expect(await send()).toMatchObject({ status: 'duplicate' });
    expect(fetchMock).not.toHaveBeenCalled();
});
test('claim indisponível falha fechado e não envia', async () => {
    raw.mockReset().mockRejectedValueOnce(new Error('private DB error'));
    expect(await send()).toMatchObject({ status: 'failed', reason: 'claim_unavailable' });
    expect(fetchMock).not.toHaveBeenCalled();
});

test('diagnóstico de número não registrado em HTTP 400 é sanitizado', async () => {
    preflight();
    fetchMock.mockResolvedValueOnce(http({ response: { message: [{ exists: false, jid: exactJid, phone }] } }, 400));
    expect(await send()).toMatchObject({ status: 'failed', reason: 'provider_number_not_registered', httpStatus: 400 });
    expect(JSON.stringify(jest.mocked(console.info).mock.calls)).not.toContain(exactJid);
});
