import React from 'react';
import { act, render, screen } from '@testing-library/react';
import TrackOrderPage from './page';

jest.mock('next/navigation', () => ({ useParams: () => ({ orderId: '91' }) }));
jest.mock('@/components/ui/morphing-infinity', () => ({ MorphingInfinity: () => null }));
jest.mock('motion/react', () => ({
  motion: {
    div: ({ initial, animate, transition, ...props }: Record<string, unknown>) => React.createElement('div', props),
  },
}));

const fetchMock = jest.mocked(global.fetch);
afterEach(() => fetchMock.mockReset());

test.each(['pronto', 'entrega', 'saiu_entrega'])('retirada em %s mostra balcão sem etapa de entrega', async status => {
  fetchMock.mockResolvedValueOnce({
    ok: true, json: async () => ({ id: 91, status, tipo_entrega: 'retirada', limitado: true, tem_entregador: true }),
  } as Response);

  render(<TrackOrderPage />);
  const pronto = await screen.findByText('Pronto para retirada');
  expect(pronto.closest('[aria-current="step"]')).toBeInTheDocument();
  expect(screen.getByText('Já pode retirar seu pedido na loja!')).toBeInTheDocument();
  expect(screen.queryByText('Saiu para Entrega')).not.toBeInTheDocument();
  expect(screen.queryByText('Seu Entregador')).not.toBeInTheDocument();
});

test('retirada finalizada mostra retirado e não entregue', async () => {
  fetchMock.mockResolvedValueOnce({
    ok: true, json: async () => ({ id: 91, status: 'finalizado', tipo_entrega: 'retirada', limitado: true }),
  } as Response);
  render(<TrackOrderPage />);
  expect((await screen.findByText('Retirado')).closest('[aria-current="step"]')).toBeInTheDocument();
  expect(screen.queryByText('Entregue')).not.toBeInTheDocument();
});

test('delivery em rota mantém saiu para entrega', async () => {
  fetchMock.mockResolvedValueOnce({
    ok: true, json: async () => ({ id: 91, status: 'saiu_entrega', tipo_entrega: 'delivery', limitado: true }),
  } as Response);
  render(<TrackOrderPage />);
  expect((await screen.findByText('Saiu para Entrega')).closest('[aria-current="step"]')).toBeInTheDocument();
  expect(screen.queryByText('Pronto para retirada')).not.toBeInTheDocument();
});

test.each([
  { tipo_entrega: 'retirada', limitado: true, help: 'Você não precisa ir à loja para retirar este pedido.' },
  { tipo_entrega: 'delivery', limitado: false, help: 'Você não precisa mais aguardar este pedido.' },
])('cancelado não mostra etapas ativas nem promete estorno ($tipo_entrega)', async ({ tipo_entrega, limitado, help }) => {
  fetchMock.mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      id: 91, status: 'cancelado', tipo_entrega, limitado, tem_entregador: true, forma_pagamento: 'pix',
    }),
  } as Response);
  render(<TrackOrderPage />);
  expect(await screen.findByRole('status')).toHaveTextContent('Pedido cancelado');
  expect(screen.getByRole('status')).toHaveTextContent(help);
  expect(screen.queryByText('Pagamento Pendente')).not.toBeInTheDocument();
  expect(screen.queryByText('Saiu para Entrega')).not.toBeInTheDocument();
  expect(screen.queryByText('Pronto para retirada')).not.toBeInTheDocument();
  expect(screen.queryByText('Seu Entregador')).not.toBeInTheDocument();
  expect(screen.queryByText(/estorno|reembolso/i)).not.toBeInTheDocument();
  if (limitado) expect(screen.queryByText('Resumo do Pedido')).not.toBeInTheDocument();
});

test('atualização de um pedido em andamento substitui a linha do tempo pelo aviso de cancelamento', async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
  try {
    for (const status of ['preparando', 'cancelado']) {
      fetchMock.mockResolvedValueOnce({
        ok: true, json: async () => ({ id: 91, status, tipo_entrega: 'delivery', limitado: true }),
      } as Response);
    }
    render(<TrackOrderPage />);
    expect(await screen.findByText('Preparando')).toBeInTheDocument();
    await act(async () => { await jest.advanceTimersByTimeAsync(30_000); });
    expect(screen.getByRole('status')).toHaveTextContent('Pedido cancelado');
    expect(screen.queryByText('Preparando')).not.toBeInTheDocument();
  } finally {
    jest.useRealTimers();
  }
});

test('rastreio completo mostra o agendamento à meia-noite em horário de Brasília', async () => {
  fetchMock.mockResolvedValueOnce({
    ok: true, json: async () => ({
      id: 91, status: 'agendado', tipo_entrega: 'retirada', limitado: false,
      horario_agendado_local: '2026-12-07T00:15:00',
    }),
  } as Response);
  render(<TrackOrderPage />);
  expect(await screen.findByRole('status')).toHaveTextContent('Pedido agendado');
  expect(screen.getByRole('status')).toHaveTextContent('Horário agendado: 07/12/2026 às 00:15 (horário de Brasília).');
  expect(screen.queryByText('Preparando')).not.toBeInTheDocument();
});

test.each([true, false])('agendado com link limitado (%s) ou horário ausente mostra só o estado', async limitado => {
  fetchMock.mockResolvedValueOnce({
    ok: true, json: async () => ({
      id: 91, status: 'agendado', tipo_entrega: 'delivery', limitado,
      horario_agendado_local: limitado ? '2026-12-07T00:15:00' : null,
    }),
  } as Response);
  render(<TrackOrderPage />);
  expect(await screen.findByRole('status')).toHaveTextContent('Pedido agendado');
  expect(screen.queryByText(/00:15|horário de Brasília/i)).not.toBeInTheDocument();
});

test.each(['pagamento_pendente', 'aguardando_pagamento'])('Pix com status %s não aparece como agendamento confirmado', async status => {
  fetchMock.mockResolvedValueOnce({
    ok: true, json: async () => ({
      id: 91, status, tipo_entrega: 'retirada', limitado: false,
      horario_agendado_local: '2026-12-07T00:15:00', forma_pagamento: 'pix',
    }),
  } as Response);
  render(<TrackOrderPage />);
  expect((await screen.findByText('Pagamento Pendente')).closest('[aria-current="step"]')).toBeInTheDocument();
  expect(screen.getByText('Aguardando confirmação do pagamento.')).toBeInTheDocument();
  expect(screen.queryByText('Pedido agendado')).not.toBeInTheDocument();
  expect(screen.queryByText(/00:15/)).not.toBeInTheDocument();
});
