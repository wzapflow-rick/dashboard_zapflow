import { getIFoodAccessToken, IFoodPollingError, pollIFoodOrders } from './ifood';

const fetchMock = jest.mocked(global.fetch);
beforeEach(() => fetchMock.mockReset());

test('o polling envia o identificador da única loja no cabeçalho documentado', async () => {
  fetchMock.mockResolvedValueOnce({ ok: true, json: async () => [] } as Response);
  await expect(pollIFoodOrders('token-ficticio', ' loja-qa ')).resolves.toEqual([]);
  expect(fetchMock).toHaveBeenCalledWith(
    'https://merchant-api.ifood.com.br/order/v1.0/events:polling',
    expect.objectContaining({
      headers: expect.objectContaining({ 'x-polling-merchants': 'loja-qa' }),
    }),
  );
});

test('não há requisição sem filtro válido', async () => {
  await expect(pollIFoodOrders('token-ficticio', 'loja-1,loja-2')).rejects.toThrow(/ID da loja/);
  expect(fetchMock).not.toHaveBeenCalled();
});

test('204 é fila vazia e não tenta interpretar corpo inexistente', async () => {
  const json = jest.fn();
  fetchMock.mockResolvedValueOnce({ ok: true, status: 204, json } as unknown as Response);
  await expect(pollIFoodOrders('token-ficticio', 'loja-qa')).resolves.toEqual([]);
  expect(json).not.toHaveBeenCalled();
});

test.each([401, 403, 429, 500])('HTTP %d é falha, não fila vazia', async status => {
  const json = jest.fn();
  fetchMock.mockResolvedValueOnce({ ok: false, status, json } as unknown as Response);
  await expect(pollIFoodOrders('token-ficticio', 'loja-qa')).rejects.toMatchObject({ name: 'IFoodPollingError', status });
  expect(json).not.toHaveBeenCalled();
});

test.each([null, { error: 'provedor' }, [null], [{ code: 'PLC' }]])(
  'resposta de polling inválida não passa por fila vazia: %p',
  async body => {
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => body } as Response);
    await expect(pollIFoodOrders('token-ficticio', 'loja-qa')).rejects.toBeInstanceOf(IFoodPollingError);
  },
);

test('não devolve texto bruto de erros de rede nem de JSON', async () => {
  fetchMock.mockRejectedValueOnce(new Error('rede-privada'));
  fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => { throw new Error('json-privado'); } } as unknown as Response);
  await expect(pollIFoodOrders('token-ficticio', 'loja-qa')).rejects.toThrow(/^Não foi possível conectar/);
  await expect(pollIFoodOrders('token-ficticio', 'loja-qa')).rejects.toThrow(/^O iFood devolveu uma resposta inválida/);
});

test.each([
  { expires_in: 7200 },
  { access_token: '  ', expires_in: 7200 },
  { access_token: 'token-novo', expires_in: 'inválido' },
  { access_token: 'token-novo', expires_in: true },
])('não aceita uma resposta de autenticação incompleta: %p', async body => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => body } as Response);
    await expect(getIFoodAccessToken({ clientId: 'id-qa', clientSecret: 'secret-qa' })).resolves.toBeNull();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('sem token ou validade'));
  } finally {
    log.mockRestore();
  }
});

test('usa o token recebido e a validade numérica', async () => {
  fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({
    access_token: 'token-novo', refresh_token: 'refresh-qa', expires_in: '7200',
  }) } as Response);
  await expect(getIFoodAccessToken({ clientId: 'id-qa', clientSecret: 'secret-qa' })).resolves.toEqual({
    accessToken: 'token-novo', refreshToken: 'refresh-qa', expiresIn: 7200,
  });
});

test('autenticação centralizada usa os nomes oficiais e lê o token documentado', async () => {
  fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ accessToken: 'token-centralizado', expiresIn: 21600 }) } as Response);
  await expect(getIFoodAccessToken({ clientId: 'id-qa', clientSecret: 'secret-qa' })).resolves.toEqual({
    accessToken: 'token-centralizado', expiresIn: 21600,
  });
  expect(Object.fromEntries(new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body)))).toEqual({
    grantType: 'client_credentials', clientId: 'id-qa', clientSecret: 'secret-qa',
  });
});

test('renovação distribuída usa o grant próprio e preserva o novo refresh token', async () => {
  fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({
    accessToken: 'token-novo', refreshToken: 'refresh-novo', expiresIn: 21600,
  }) } as Response);
  await expect(getIFoodAccessToken({
    grantType: 'refresh_token', clientId: 'id-qa', clientSecret: 'secret-qa', refreshToken: 'refresh-qa',
  })).resolves.toEqual({ accessToken: 'token-novo', refreshToken: 'refresh-novo', expiresIn: 21600 });
  expect(Object.fromEntries(new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body)))).toEqual({
    grantType: 'refresh_token', clientId: 'id-qa', clientSecret: 'secret-qa', refreshToken: 'refresh-qa',
  });
});
