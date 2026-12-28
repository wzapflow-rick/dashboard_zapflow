/** @jest-environment node */
import { buscarLeads, importarLeads } from './captacao';
import { importarContato } from './remarketing';
import { pg } from '@/lib/postgres';

jest.mock('@/lib/admin-session', () => ({ requireAdminSession: jest.fn().mockResolvedValue({ username: 'teste' }) }));
jest.mock('@/lib/postgres', () => ({ pg: { raw: jest.fn(), findOne: jest.fn(), create: jest.fn(), update: jest.fn() } }));
jest.mock('./remarketing', () => ({ importarContato: jest.fn() }));

const fetchMock = global.fetch as jest.Mock;
const importarMock = importarContato as jest.Mock;
beforeEach(() => {
  jest.clearAllMocks();
  (pg.raw as jest.Mock).mockResolvedValue([]);
  (pg.findOne as jest.Mock).mockResolvedValue(null);
  (pg.create as jest.Mock).mockResolvedValue({ id: 123 });
  importarMock.mockResolvedValue({ success: true });
});
it('mapa não comprova delivery ativo nem WhatsApp; filtra só formato de telefone', async () => {
  fetchMock.mockResolvedValueOnce({ ok: true, json: async () => [{ boundingbox: ['-24', '-23', '-47', '-46'] }] });
  fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ elements: [
    { type: 'node', id: 1, tags: { name: 'Pizzaria Teste A', phone: '(11) 90000-0000' } },
    { type: 'node', id: 2, tags: { name: 'Pizzaria Teste B', phone: '(11) 90000-0001', delivery: 'yes' } },
    { type: 'node', id: 3, tags: { name: 'Pizzaria Teste C', phone: '1234', delivery: 'no' } },
  ] }) });
  const res = await buscarLeads({ cidade: 'Cidade Teste', tipoComida: 'pizza' });
  expect(res.success).toBe(true);
  expect(res.leads?.map(l => [l.telefone, l.delivery])).toEqual([
    ['5511900000000','nao_informado'], ['5511900000001','informado'],
  ]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(importarMock).not.toHaveBeenCalled();
});
it('importação usa marcador de telefone não verificado e não inventa JID', async () => {
  const base = { nome: 'Loja Teste', endereco: null, rating: null, total_avaliacoes: null, tipo: null, google_maps_uri: null, jaExiste: false };
  const res = await importarLeads({
    cidade: 'Teste', tipoComida: 'pizza',
    leads: [{ ...base, place_id: 'osm:node:1', telefone: '+55 11 90000-0000' },
      { ...base, place_id: 'osm:node:2', telefone: '1234' }],
  });
  expect(res).toEqual({ success: true, importados: 1, pulados: 1, idsImportados: ['osm:node:1'] });
  expect(importarMock).toHaveBeenCalledTimes(1);
  expect(importarMock).toHaveBeenCalledWith({
    remote_jid: 'telefone:5511900000000', telefone: '5511900000000', nome: 'Loja Teste', origem: 'captacao',
  });
  expect(fetchMock).not.toHaveBeenCalled();
});
