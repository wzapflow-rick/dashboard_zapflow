import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import InsumosManagement from './insumos-management';
import { adjustInsumo, getInsumosForManagement, getReceitaDoProduto, saveReceitaDoProduto, upsertInsumo } from '@/app/actions/insumos';

jest.mock('@/app/actions/insumos', () => ({
  getInsumosForManagement: jest.fn(), adjustInsumo: jest.fn(), deleteInsumo: jest.fn(), upsertInsumo: jest.fn(),
  getReceitaDoProduto: jest.fn(), saveReceitaDoProduto: jest.fn(),
}));
jest.mock('@/app/actions/products', () => ({ getProducts: jest.fn(async () => [{ id: 45, nome: 'Combo' }]) }));
jest.mock('sonner', () => ({ toast: { success: jest.fn() } }));

const bread = { id: 4, nome: 'Pão', quantidade_atual: 2, estoque_minimo: 3, unidade_medida: 'UN', custo_por_unidade: 0, empresa_id: 10 };
const cheese = { ...bread, id: 5, nome: 'Muçarela', quantidade_atual: 8, unidade_medida: 'KG' };

beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
});
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getInsumosForManagement).mockResolvedValue([bread, cheese]);
});
async function openStock() {
  render(<InsumosManagement />);
  await screen.findByRole('heading', { name: bread.nome });
}

test('filtra reposição e busca sem exigir acento', async () => {
  await openStock();
  fireEvent.click(screen.getByRole('button', { name: /precisam de reposição/i }));
  expect(screen.queryByRole('heading', { name: cheese.nome })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /todos/i }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'mucarela' } });
  expect(screen.queryByRole('heading', { name: bread.nome })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: cheese.nome })).toBeInTheDocument();
});

test('cadastra quantidade decimal sem obrigar custo ou estoque mínimo', async () => {
  await openStock();
  jest.mocked(upsertInsumo).mockResolvedValue({ ...bread, id: 6, nome: 'Frango', quantidade_atual: 1.5 });
  fireEvent.click(screen.getByRole('button', { name: 'Cadastrar insumo' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText('Nome do insumo'), { target: { value: 'Frango' } });
  fireEvent.change(dialog.getByLabelText(/já tem em estoque/i), { target: { value: '1,5' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Salvar insumo' }));
  expect(await screen.findByRole('heading', { name: 'Frango' })).toBeInTheDocument();
  expect(upsertInsumo).toHaveBeenCalledWith({ nome: 'Frango', quantidade_atual: 1.5, unidade_medida: 'UN', estoque_minimo: 0, custo_por_unidade: 0 });
});

test('soma entrada e usa saldo retornado pelo servidor', async () => {
  await openStock();
  jest.mocked(adjustInsumo).mockResolvedValue({ ...bread, quantidade_atual: 8 });
  fireEvent.click(screen.getByRole('button', { name: 'Atualizar estoque de Pão' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText(/quanto chegou/i), { target: { value: '5' } });
  expect(dialog.getByText('Saldo físico previsto: 7 un')).toBeInTheDocument();
  fireEvent.click(dialog.getByRole('button', { name: 'Confirmar atualização' }));
  expect(await screen.findByText('8 un')).toBeInTheDocument();
  expect(adjustInsumo).toHaveBeenCalledWith(4, 5, 'entrada', 2);
});

test('mantém correção aberta com saldo atualizado em caso de conflito', async () => {
  await openStock();
  jest.mocked(adjustInsumo).mockRejectedValue(new Error('saldo alterado'));
  jest.mocked(getInsumosForManagement).mockResolvedValue([{ ...bread, quantidade_atual: 1 }, cheese]);
  fireEvent.click(screen.getByRole('button', { name: 'Atualizar estoque de Pão' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.click(dialog.getByRole('radio', { name: 'Corrigir saldo' }));
  fireEvent.change(dialog.getByLabelText(/quanto você contou/i), { target: { value: '0' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Confirmar atualização' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent('O saldo pode ter mudado');
  await waitFor(() => expect(dialog.getByText(/Saldo físico: 1 un/)).toBeInTheDocument());
  expect(adjustInsumo).toHaveBeenCalledWith(4, 0, 'ajuste', 2);
});

test('configura uma receita e não permite salvar quando sua leitura falha', async () => {
  await openStock();
  jest.mocked(getReceitaDoProduto).mockRejectedValueOnce(new Error('database')).mockResolvedValueOnce([]);
  jest.mocked(saveReceitaDoProduto).mockResolvedValue({ success: true });
  fireEvent.click(screen.getByRole('button', { name: 'Configurar receita' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(await dialog.findByLabelText('Produto'), { target: { value: '45' } });
  await dialog.findByRole('alert');
  expect(dialog.getByRole('button', { name: 'Salvar receita' })).toBeDisabled();
  fireEvent.click(dialog.getByRole('button', { name: 'Tentar novamente' }));
  fireEvent.change(await dialog.findByLabelText('Adicionar insumo à receita'), { target: { value: '5' } });
  fireEvent.change(dialog.getByLabelText('Muçarela (kg)'), { target: { value: '0,15' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Salvar receita' }));
  await waitFor(() => expect(saveReceitaDoProduto).toHaveBeenCalledWith('45', [{ insumo_id: 5, quantidade_necessaria: 0.15 }]));
});


test('não arredonda silenciosamente uma entrada com mais de duas casas', async () => {
  await openStock();
  fireEvent.click(screen.getByRole('button', { name: 'Atualizar estoque de Pão' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText(/quanto chegou/i), { target: { value: '0,001' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Confirmar atualização' }));
  expect(dialog.getByRole('alert')).toHaveTextContent('até duas casas decimais');
  expect(adjustInsumo).not.toHaveBeenCalled();
});


test('distingue o saldo físico dos insumos reservados para outros pedidos', async () => {
  jest.mocked(getInsumosForManagement).mockResolvedValueOnce([{ ...bread, quantidade_disponivel: 0, quantidade_reservada: 2 }, cheese]);
  render(<InsumosManagement automationEnabled />);
  expect(await screen.findByText('Disponível: 0 un')).toBeInTheDocument();
  expect(screen.getByText('Físico: 2 un')).toBeInTheDocument();
  expect(screen.getByText('Reservado: 2 un')).toBeInTheDocument();
  expect(screen.getByText('Sem estoque')).toBeInTheDocument();
});
