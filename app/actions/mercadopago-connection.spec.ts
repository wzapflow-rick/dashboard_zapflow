/** @jest-environment node */

import { getMe } from './auth';
import { getMPConnectionStatus } from './mercadopago';
import { pg } from '@/lib/postgres';

jest.mock('./auth', () => ({
    getMe: jest.fn(async () => ({ empresaId: 17 })),
}));
jest.mock('@/lib/postgres', () => ({ pg: { findOne: jest.fn() } }));

const findOne = jest.mocked(pg.findOne);
const fetchMock = jest.mocked(global.fetch);

beforeEach(() => {
    findOne.mockReset();
    fetchMock.mockClear();
});

test('lê apenas as credenciais da loja logada, sem contatar o Mercado Pago nem devolver token', async () => {
    findOne.mockResolvedValueOnce({ mp_access_token: 'token-local-ficticio', mp_user_id: 123 });
    expect(await getMPConnectionStatus()).toEqual({ state: 'configured', userId: '123', onlineOptions: { pix: true, cartao: false } });
    expect(findOne).toHaveBeenCalledWith('pagamentos_config', expect.objectContaining({
        where: { empresa_id: 17 },
    }));
    expect(fetchMock).not.toHaveBeenCalled();
});

test('distingue conta sem credenciais, configuração incompleta e erro do banco', async () => {
    findOne.mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ mp_access_token: ' ', mp_user_id: null })
        .mockRejectedValueOnce(new Error('Falha simulada'));
    expect(await getMPConnectionStatus()).toEqual({ state: 'not_configured', userId: null, onlineOptions: { pix: false, cartao: false } });
    expect(await getMPConnectionStatus()).toEqual({ state: 'incomplete', userId: null, onlineOptions: { pix: false, cartao: false } });
    expect(await getMPConnectionStatus()).toEqual({ state: 'unavailable', userId: null, onlineOptions: null });
    expect(fetchMock).not.toHaveBeenCalled();
});

test('não consulta o banco se não houver sessão', async () => {
    jest.mocked(getMe).mockResolvedValueOnce(null);
    expect(await getMPConnectionStatus()).toEqual({ state: 'unavailable', userId: null, onlineOptions: null });
    expect(findOne).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
});


test('informa cartão somente com chave própria e nunca devolve a credencial', async () => {
    findOne.mockResolvedValueOnce({ mp_access_token: 'token-ficticio', mp_public_key: 'chave-publica-qa', mp_user_id: '84' });
    expect(await getMPConnectionStatus()).toEqual({
        state: 'configured', userId: '84', onlineOptions: { pix: true, cartao: true },
    });
    expect(fetchMock).not.toHaveBeenCalled();
});
