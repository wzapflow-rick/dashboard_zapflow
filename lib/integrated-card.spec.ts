import { CARD_AWAITING_PROVIDER_MESSAGE, assertCanMoveOrderWithCard, isIntegratedCardApproved, isWaitingForCardConfirmation } from './integrated-card';

const card = { origem: 'cardapio_publico', forma_pagamento: 'cartao' };
test.each([
  { status: 'pagamento_pendente' },
  { status: 'aguardando_pagamento' },
  { status: 'pendente', status_pagamento: 'cartao_nao_iniciado' },
  { status: 'pendente', status_pagamento: 'cartao_envio_iniciado' },
  { status: 'preparando', payment_id: '100', status_pagamento: 'pendente' },
])('keeps unpaid online card out of fulfillment (%j)', (state) => {
  const order = { ...card, ...state };
  expect(isWaitingForCardConfirmation(order)).toBe(true);
  for (const next of ['pendente', 'preparando', 'pronto', 'entrega', 'finalizado']) {
    expect(() => assertCanMoveOrderWithCard(order, next)).toThrow(CARD_AWAITING_PROVIDER_MESSAGE);
  }
});

test.each([
  { ...card, status: 'pendente' },
  { ...card, status: 'agendado' },
  { ...card, status: 'pendente', origem: 'balcao' },
  { ...card, status: 'pendente', status_pagamento: 'aprovado', payment_id: '100' },
])('allows external and approved card orders (%j)', (order) => {
  expect(isWaitingForCardConfirmation(order)).toBe(false);
  expect(() => assertCanMoveOrderWithCard(order, 'preparando')).not.toThrow();
  expect(isIntegratedCardApproved(order)).toBe('status_pagamento' in order);
});
