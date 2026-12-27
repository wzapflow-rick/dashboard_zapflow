import { getOwnerNewOrderMessage, getStatusMessage } from './messages';

test('WhatsApp confirma pagamento antecipado sem dizer que o preparo já foi liberado', () => {
  const text = getStatusMessage('aprovado', 7, true, '/track/teste', 1, '2026-12-04 12:30:00');
  expect(text).toContain('Pagamento confirmado');
  expect(text).toContain('agendado para 04/12/2026 às 12:30');
  expect(text).not.toMatch(/liberado|começar a preparar/i);
  expect(text).toContain('/track/teste');
});

test('aviso de pronto não diz que o delivery já está em rota', () => {
  const delivery = getStatusMessage('pronto', 7, true, '/track/teste');
  expect(delivery).toContain('aguarda a saída para entrega');
  expect(delivery).not.toContain('Entrega em andamento');
  expect(getStatusMessage('entrega', 7, true, '/track/teste')).toContain('Saiu para Entrega');
  expect(getStatusMessage('pronto', 7, false, '/track/teste')).toContain('Pronto para Retirada');
});

const ownerOrder = {
  orderId: 42, total: 48, clienteNome: 'Cliente QA', clienteTelefone: '11900000000',
  isDelivery: true, endereco: 'Rua de Teste, 10, Centro', itens: '• Combo x2', pagamento: 'PIX',
};

test.each(['2026-12-27T22:30:00', '2026-12-27 22:30:00.123456'])('aviso ao lojista preserva a data local do agendamento %s', agendadoPara => {
  const text = getOwnerNewOrderMessage({
    ...ownerOrder, agendadoPara, pagamentoConfirmado: true,
    observacoes: 'Sem cebola\n📅 Agendado para: 27/12/2026 às 22:30\n📍 Endereço: Rua de Teste, 10, Centro',
  });
  expect(text).toContain('📅 *Novo pedido agendado!*');
  for (const item of ['Pedido #42', 'Cliente QA', '11900000000', '*Entrega agendada:* 27/12/2026 às 22:30', 'Rua de Teste, 10, Centro', 'Combo x2', 'PIX (confirmado)', 'Sem cebola', '48,00']) expect(text).toContain(item);
  expect(text.match(/27\/12\/2026 às 22:30/g)).toHaveLength(1);
  expect(text.match(/Rua de Teste, 10, Centro/g)).toHaveLength(1);
  expect(text).not.toContain('Novo pedido recebido');
});

test('retirada agendada sem pagamento integrado não diz que foi paga', () => {
  const text = getOwnerNewOrderMessage({ ...ownerOrder, isDelivery: false, agendadoPara: '2026-12-28T09:00:00', pagamento: 'Dinheiro', pagamentoConfirmado: false });
  expect(text).toContain('*Retirada agendada:* 28/12/2026 às 09:00');
  expect(text).toContain('*Pagamento:* Dinheiro (a confirmar pela loja)');
  expect(text).not.toContain('(confirmado)');
  expect(text).not.toContain('Endereço:');
});

test('pedido imediato mantém a mensagem anterior e não ganha data ou confirmação extra', () => {
  const original = getOwnerNewOrderMessage({ ...ownerOrder, observacoes: 'Sem cebola' });
  const current = getOwnerNewOrderMessage({ ...ownerOrder, observacoes: 'Sem cebola', agendadoPara: null, pagamentoConfirmado: true });
  expect(current).toBe(original);
  expect(current).toContain('🔔 *Novo pedido recebido!*');
  expect(current).not.toContain('agendado');
});

test('agendamento legado sem data utilizável não inventa horário', () => {
  const text = getOwnerNewOrderMessage({ ...ownerOrder, agendadoPara: '' });
  expect(text).toContain('Novo pedido agendado');
  expect(text).toContain('Confira o horário na Expedição');
});
