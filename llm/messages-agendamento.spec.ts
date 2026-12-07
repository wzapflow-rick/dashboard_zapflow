import { getStatusMessage } from './messages';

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
