import { getContatos, getHistorico, getFila } from './remarketing';
import { pg } from '@/lib/postgres';
import { requireAdminSession } from '@/lib/admin-session';

jest.mock('@/lib/postgres', () => ({ pg: { raw: jest.fn() } }));
jest.mock('@/lib/admin-session', () => ({ requireAdminSession: jest.fn() }));

const raw = pg.raw as jest.Mock;

beforeEach(() => {
  jest.resetAllMocks();
  (requireAdminSession as jest.Mock).mockResolvedValue({});
});

test('leads use four round trips with correct page relations and untouched contacts with no links', async () => {
  raw.mockResolvedValueOnce([{ total: '5' }])
    .mockResolvedValueOnce([{ id: 21, nome: 'Loja' }, { id: 23, nome: 'Loja 2' }])
    .mockResolvedValueOnce([{ contato_id: 21, id: 1, nome: 'Etiqueta A' }, { contato_id: 21, id: 2, nome: 'Etiqueta B' }])
    .mockResolvedValueOnce([{ contato_id: 21, id: 7, nome: 'Cat' }]);

  const result = await getContatos(2, 2, 'Loja');
  expect(result.success).toBe(true);
  expect(result.pagination).toEqual({ page: 2, limit: 2, total: 5, totalPages: 3 });
  expect(raw).toHaveBeenCalledTimes(4);
  expect(raw.mock.calls[0][1]).toEqual(['%Loja%']);
  expect(raw.mock.calls[1][0]).toContain('LIMIT $2 OFFSET $3');
  expect(raw.mock.calls[1][1]).toEqual(['%Loja%', 2, 2]);
  expect(raw.mock.calls[2][0]).toContain('ANY($1::integer[])');
  expect(raw.mock.calls[2][1]).toEqual([[21, 23]]);
  expect(raw.mock.calls[3][1]).toEqual([[21, 23]]);
  expect(result.contatos).toEqual([
    { id: 21, nome: 'Loja', etiquetas: [{ id: 1, nome: 'Etiqueta A' }, { id: 2, nome: 'Etiqueta B' }], categorias: [{ id: 7, nome: 'Cat' }] },
    { id: 23, nome: 'Loja 2', etiquetas: [], categorias: [] },
  ]);
});

test('empty lead page needs only total and page queries', async () => {
  raw.mockResolvedValueOnce([{ total: '0' }]).mockResolvedValueOnce([]);
  expect(await getContatos()).toMatchObject({ success: true, contatos: [], pagination: { total: 0 } });
  expect(raw).toHaveBeenCalledTimes(2);
});

test('history type filters both global count and list before pagination', async () => {
  raw.mockResolvedValueOnce([{ total: '51' }]).mockResolvedValueOnce([{ id: 6, tipo: 'msg_erro' }]);
  const result = await getHistorico(2, 50, 42, 'msg_erro');
  expect(result).toMatchObject({ success: true, pagination: { total: 51, page: 2, totalPages: 2 }, historico: [{ id: 6, tipo: 'msg_erro' }] });
  expect(raw.mock.calls[0][0]).toContain('h.contato_id = $1 AND h.tipo = $2');
  expect(raw.mock.calls[1][0]).toContain('h.contato_id = $1 AND h.tipo = $2');
  expect(raw.mock.calls[1][0]).toContain('LIMIT $3 OFFSET $4');
  expect(raw.mock.calls[0][1]).toEqual([42, 'msg_erro']);
  expect(raw.mock.calls[1][1]).toEqual([42, 'msg_erro', 50, 50]);
});

test('filter by history type alone remains parameterized', async () => {
  raw.mockResolvedValueOnce([{ total: '0' }]).mockResolvedValueOnce([]);
  await getHistorico(1, 50, undefined, 'msg_enviada');
  expect(raw.mock.calls[0][0]).toContain('AND h.tipo = $1');
  expect(raw.mock.calls[1][1]).toEqual(['msg_enviada', 50, 0]);
});

test('queue status filter binds pagination and global counts remain unfiltered', async () => {
  raw.mockResolvedValueOnce([{ total: '2' }]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ status: 'enviado', total: '7' }]);
  expect(await getFila(2, 1, 'erro')).toMatchObject({ success: true, contagens: { enviado: 7 }, pagination: { total: 2 } });
  expect(raw.mock.calls[1][0]).toContain('LIMIT $2 OFFSET $3');
  expect(raw.mock.calls[1][1]).toEqual(['erro', 1, 1]);
  expect(raw.mock.calls[2][0]).not.toContain('WHERE');
});

test('invalid paging is rejected without querying SQL', async () => {
  expect(await getContatos(0)).toHaveProperty('success', false);
  expect(await getHistorico(1, -1)).toHaveProperty('success', false);
  expect(await getFila(1, 1001)).toHaveProperty('success', false);
  expect(raw).not.toHaveBeenCalled();
});
