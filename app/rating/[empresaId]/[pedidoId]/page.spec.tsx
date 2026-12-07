import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import RatingPage from './page';

jest.mock('@/components/ui/morphing-infinity', () => ({ MorphingInfinity: () => null }));
jest.mock('motion/react', () => ({
  motion: {
    div: ({ initial, animate, ...props }: Record<string, unknown>) => React.createElement('div', props),
  },
}));

test('reenvio já gravado recebe aviso sem dizer que salvou uma nova avaliação', async () => {
  jest.mocked(global.fetch).mockReset().mockImplementation(async (url, options) => ({
    ok: !options?.method, status: options?.method === 'POST' ? 409 : 200,
    json: async () => options?.method === 'POST' ? { code: 'already_rated' }
      : String(url).startsWith('/api/ratings?') ? { avaliar_entrega: true } : {},
  }) as Response);
  render(<RatingPage params={Promise.resolve({ empresaId: '1', pedidoId: '42' })} />);

  fireEvent.click(await screen.findByRole('button', { name: 'Comida: 5 estrelas' }));
  expect(screen.getByRole('button', { name: 'Enviar Avaliação' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Entrega: 4 estrelas' }));
  fireEvent.click(screen.getByRole('button', { name: 'Enviar Avaliação' }));
  expect(await screen.findByRole('heading', { name: 'Pedido já avaliado' })).toBeInTheDocument();
  expect(screen.getByText('A avaliação anterior foi mantida.')).toBeInTheDocument();
  expect(screen.queryByText('Sua avaliação foi enviada com sucesso.')).not.toBeInTheDocument();
});

test('retirada só pede a avaliação de comida e envia sem nota de entrega', async () => {
  jest.mocked(global.fetch).mockReset().mockImplementation(async (url, options) => ({
    ok: true, status: 200,
    json: async () => options?.method === 'POST' ? { success: true }
      : String(url).startsWith('/api/ratings?') ? { avaliar_entrega: false } : {},
  }) as Response);
  render(<RatingPage params={Promise.resolve({ empresaId: '1', pedidoId: '42' })} />);

  expect(await screen.findByRole('heading', { name: 'Comida' })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Entrega' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Comida: 5 estrelas' }));
  fireEvent.click(screen.getByRole('button', { name: 'Enviar Avaliação' }));
  expect(await screen.findByText('Sua avaliação foi enviada com sucesso.')).toBeInTheDocument();
  const [, request] = jest.mocked(global.fetch).mock.calls.find(([, options]) => options?.method === 'POST')!;
  expect(JSON.parse(String(request?.body))).toMatchObject({ nota_comida: 5, nota_entrega: null });
});

test.each(['servidor', 'rede', 'sem confirmação'])('falha de %s mantém notas e comentário até reenvio manual', async tipoFalha => {
  const mock = jest.mocked(global.fetch);
  let envios = 0;
  mock.mockReset().mockImplementation(async (url, options) => {
    if (options?.method !== 'POST') {
      return { ok: true, status: 200, json: async () => String(url).startsWith('/api/ratings?') ? { avaliar_entrega: true } : {} } as Response;
    }
    envios++;
    if (envios === 1) {
      if (tipoFalha === 'rede') throw new TypeError('Falha simulada de conexão');
      if (tipoFalha === 'sem confirmação') return { ok: true, status: 200, json: async () => ({}) } as Response;
      return { ok: false, status: 500, json: async () => ({ error: 'detalhe interno não deve aparecer' }) } as Response;
    }
    return { ok: true, status: 200, json: async () => ({ success: true }) } as Response;
  });
  render(<RatingPage params={Promise.resolve({ empresaId: '1', pedidoId: '42' })} />);

  const comida = await screen.findByRole('button', { name: 'Comida: 5 estrelas' });
  const entrega = screen.getByRole('button', { name: 'Entrega: 4 estrelas' });
  const comentario = screen.getByRole('textbox');
  fireEvent.click(comida);
  fireEvent.click(entrega);
  fireEvent.change(comentario, { target: { value: 'Comentário da avaliação QA' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enviar Avaliação' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível confirmar o envio');
  expect(screen.queryByText(/detalhe interno|enviada com sucesso/i)).not.toBeInTheDocument();
  expect(comida).toHaveAttribute('aria-pressed', 'true');
  expect(entrega).toHaveAttribute('aria-pressed', 'true');
  expect(comentario).toHaveValue('Comentário da avaliação QA');
  expect(envios).toBe(1);

  const retry = screen.getByRole('button', { name: 'Tentar novamente' });
  expect(retry).toBeEnabled();
  fireEvent.click(retry);
  expect(await screen.findByText('Sua avaliação foi enviada com sucesso.')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  const posts = mock.mock.calls.filter(([, options]) => options?.method === 'POST');
  expect(posts).toHaveLength(2);
  expect(posts[1][1]?.body).toBe(posts[0][1]?.body);
  expect(JSON.parse(String(posts[1][1]?.body))).toMatchObject({
    nota_comida: 5, nota_entrega: 4, comentario: 'Comentário da avaliação QA',
  });
});
