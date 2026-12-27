jest.mock('@/lib/order-tracking', () => ({ getTrackingPath: jest.fn() }));

test('aviso de pedido agendado é enviado ao telefone da loja pela instância central', async () => {
  const env = { ...process.env };
  const fakeUrl = 'https://evolution.test.invalid';
  const fetchMock = jest.mocked(fetch);
  try {
    // Não usa credenciais reais, nem faz requisições de rede.
    process.env.EVOLUTION_API_URL = fakeUrl;
    process.env.EVOLUTION_API_KEY = 'ficticio-teste';
    process.env.EVOLUTION_INSTANCE = 'central-teste';
    fetchMock.mockReset().mockResolvedValue(new Response(JSON.stringify({ success: true })));
    const { sendOwnerNewOrderMessage } = require('./whatsapp') as typeof import('./whatsapp');
    expect(await sendOwnerNewOrderMessage({
      ownerPhone: '(11) 91111-1111', orderId: 42, total: 50, clienteNome: 'QA',
      clienteTelefone: '11900000000', isDelivery: true, endereco: 'Rua QA, 10',
      itens: [{ nome: 'Combo', quantidade: 2, preco: 25, observacao: 'sem cebola' }],
      pagamento: 'PIX', pagamentoConfirmado: true, agendadoPara: '2026-12-28 09:00:00',
    })).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${fakeUrl}/message/sendText/central-teste`);
    const body = JSON.parse(String(init?.body));
    expect(body.number).toBe('5511911111111@s.whatsapp.net');
    expect(body.text).toContain('Novo pedido agendado!');
    expect(body.text).toContain('Entrega agendada:* 28/12/2026 às 09:00');
    expect(body.text).toContain('Combo x2 (sem cebola)');
    expect(body.text).toContain('PIX (confirmado)');
  } finally {
    process.env = env;
    fetchMock.mockReset();
  }
});
