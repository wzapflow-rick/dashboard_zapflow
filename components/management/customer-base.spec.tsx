import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import CustomerBase from './customer-base';
import { getCustomers, getCustomerHistory } from '@/app/actions/customers';
import { toggleBotStatus } from '@/app/actions/bot';
import { toast } from 'sonner';
import { createManualOrder } from '@/app/actions/orders';
import { checkCustomerByPhone } from '@/app/actions/public-orders';

jest.mock('@/app/actions/customers', () => ({
  getCustomers: jest.fn(), getCustomerHistory: jest.fn(async () => []),
}));
jest.mock('@/app/actions/bot', () => ({ toggleBotStatus: jest.fn() }));
jest.mock('@/components/modals/order-details-modal', () => () => null);
jest.mock('@/components/ui/morphing-infinity', () => ({ MorphingInfinity: () => null }));
jest.mock('@/components/expedition/register-customer-modal', () => () => null);
jest.mock('@/app/actions/auth', () => ({ getMe: jest.fn(async () => ({ empresaId: 1 })) }));
jest.mock('@/app/actions/products', () => ({
  getProducts: jest.fn(async () => [{ id: 41, nome: 'Produto fictício QA', preco: 25 }]),
  getCategories: jest.fn(async () => []),
}));
jest.mock('@/app/actions/grupos-slots', () => ({ getCompositeProducts: jest.fn(async () => []) }));
jest.mock('@/app/actions/public-orders', () => ({ checkCustomerByPhone: jest.fn(async () => null) }));
jest.mock('@/app/actions/orders', () => ({ createManualOrder: jest.fn(async () => ({ id: 71 })) }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('motion/react', () => ({
  AnimatePresence: ({ children }: React.PropsWithChildren) => children,
  motion: {
    div: ({ initial, animate, exit, transition, ...props }: Record<string, unknown>) =>
      React.createElement('div', props),
  },
}));

test('mostra a mesma data na lista e na ficha sem aplicar o fuso do navegador outra vez', async () => {
  const profile = {
    id: 1, empresa_id: 1, nome: 'Cliente QA', telefone: '11900000000', bairro_entrega: '', endereco_completo: '',
    criado_em: null, qtd_pedidos: 2, valor_total_gasto: 35, pontos_fidelidade: 0, ultima_compra: '2026-12-03',
  };
  jest.mocked(getCustomers).mockResolvedValue([
    profile, { ...profile, id: 2, nome: 'Sem compras', ultima_compra: null },
  ]);
  render(<CustomerBase />);
  const table = screen.getByRole('table');
  expect(await within(table).findByText('03/12/2026')).toHaveAttribute('datetime', '2026-12-03');
  expect(within(table).getByText('Sem data registrada')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Abrir histórico de Cliente QA' }));
  expect(await screen.findByText('Histórico de Pedidos')).toBeInTheDocument();
  expect(screen.getAllByText('03/12/2026')).toHaveLength(2);
  await screen.findByText('Nenhum pedido encontrado');
});


test('abre o formulário para a ficha selecionada, só cria ao finalizar e recarrega o histórico', async () => {
  const first = {
    id: 1, empresa_id: 1, nome: 'Cliente fictício A', telefone: '+55 (11) 90000-0000', bairro_entrega: '',
    endereco_completo: '', criado_em: null, qtd_pedidos: 0, valor_total_gasto: 0, pontos_fidelidade: 0, ultima_compra: null,
  };
  const second = { ...first, id: 2, nome: 'Cliente fictício B', telefone: '21900000000' };
  jest.mocked(getCustomers).mockReset().mockResolvedValue([first, second]);
  jest.mocked(getCustomerHistory).mockClear();
  jest.mocked(createManualOrder).mockClear();
  jest.mocked(checkCustomerByPhone).mockClear();
  render(<CustomerBase />);

  fireEvent.click(await screen.findByRole('button', { name: 'Abrir histórico de Cliente fictício A' }));
  fireEvent.click(screen.getByRole('button', { name: 'Criar Novo Pedido' }));
  const dialog = screen.getByRole('dialog', { name: 'Novo Pedido' });
  expect(within(dialog).getByRole('textbox', { name: 'Nome Completo' })).toHaveValue(first.nome);
  expect(within(dialog).getByRole('textbox', { name: 'WhatsApp' })).toHaveValue(first.telefone);
  expect(within(dialog).getByRole('button', { name: 'FINALIZAR' })).toBeDisabled();
  expect(createManualOrder).not.toHaveBeenCalled();
  expect(checkCustomerByPhone).not.toHaveBeenCalled();

  fireEvent.click(await within(dialog).findByRole('button', { name: /Produto fictício QA/ }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'FINALIZAR' }));
  await waitFor(() => expect(createManualOrder).toHaveBeenCalledWith(expect.objectContaining({
    cliente_nome: first.nome, telefone_cliente: first.telefone, valor_total: 25,
    chaveReenvio: expect.stringMatching(/^[a-f0-9-]{36}$/i),
  })));
  expect(await screen.findByText('Histórico de Pedidos')).toBeInTheDocument();
  await waitFor(() => expect(getCustomerHistory).toHaveBeenCalledTimes(2));

  fireEvent.click(screen.getByRole('button', { name: 'Abrir histórico de Cliente fictício B' }));
  fireEvent.click(screen.getByRole('button', { name: 'Criar Novo Pedido' }));
  const next = screen.getByRole('dialog', { name: 'Novo Pedido' });
  expect(within(next).getByRole('textbox', { name: 'Nome Completo' })).toHaveValue(second.nome);
  expect(within(next).getByRole('textbox', { name: 'WhatsApp' })).toHaveValue(second.telefone);
  expect(within(next).getByRole('button', { name: 'FINALIZAR' })).toBeDisabled();
  expect(createManualOrder).toHaveBeenCalledTimes(1);

  fireEvent.click(within(next).getAllByRole('button', { name: 'Fechar novo pedido' })[0]);
  expect(await screen.findByText('Histórico de Pedidos')).toBeInTheDocument();
  expect(screen.queryByRole('dialog', { name: 'Novo Pedido' })).not.toBeInTheDocument();
  expect(createManualOrder).toHaveBeenCalledTimes(1);
  await screen.findByText('Nenhum pedido encontrado');
});

const botProfile = {
  id: 41, empresa_id: 1, nome: 'Cliente do modo QA', telefone: '+55 (11) 90000-0000', bairro_entrega: '',
  endereco_completo: '', criado_em: null, qtd_pedidos: 0, valor_total_gasto: 0, pontos_fidelidade: 0, ultima_compra: null,
};

test('mantém o atendimento humano na ficha fechada/reaberta e após a recarga', async () => {
  jest.mocked(getCustomers).mockReset().mockResolvedValue([{ ...botProfile, modo_robo: true }]);
  jest.mocked(toggleBotStatus).mockReset().mockResolvedValue({ success: true, botActive: false });
  const view = render(<CustomerBase />);
  const open = () => screen.findByRole('button', { name: 'Abrir histórico de Cliente do modo QA' });

  fireEvent.click(await open());
  expect(screen.getByText('Robô selecionado')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Selecionar atendimento humano' }));
  expect(await screen.findByText('Atendimento humano selecionado')).toBeInTheDocument();
  expect(toggleBotStatus).toHaveBeenCalledWith(botProfile.id, false);
  fireEvent.click(screen.getByRole('button', { name: 'Fechar ficha do cliente' }));
  fireEvent.click(await open());
  expect(screen.getByText('Atendimento humano selecionado')).toBeInTheDocument();

  view.unmount();
  jest.mocked(getCustomers).mockResolvedValue([{ ...botProfile, modo_robo: false }]);
  render(<CustomerBase />);
  fireEvent.click(await open());
  expect(screen.getByText('Atendimento humano selecionado')).toBeInTheDocument();
  expect(screen.queryByText('Robô selecionado')).not.toBeInTheDocument();
  await screen.findByText('Nenhum pedido encontrado');
});

test('quando a preferência não foi definida, não inventa modo e mantém o estado se falhar ao salvar', async () => {
  jest.mocked(getCustomers).mockReset().mockResolvedValue([{ ...botProfile, modo_robo: null }]);
  jest.mocked(toggleBotStatus).mockReset().mockResolvedValue({ error: 'Sem gravação' });
  jest.mocked(toast.error).mockClear();
  render(<CustomerBase />);
  fireEvent.click(await screen.findByRole('button', { name: 'Abrir histórico de Cliente do modo QA' }));
  expect(screen.getByText('Modo não definido')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Selecionar atendimento humano' }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Não foi possível salvar o modo de atendimento.'));
  expect(screen.getByText('Modo não definido')).toBeInTheDocument();
  expect(screen.queryByText('Robô selecionado')).not.toBeInTheDocument();
  expect(screen.queryByText('Atendimento humano selecionado')).not.toBeInTheDocument();
});

test('uma instalação sem modo por ficha não oferece um botão que não consegue gravar', async () => {
  jest.mocked(getCustomers).mockReset().mockResolvedValue([botProfile]);
  render(<CustomerBase />);
  fireEvent.click(await screen.findByRole('button', { name: 'Abrir histórico de Cliente do modo QA' }));
  expect(screen.getByText('Modo indisponível')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /selecionar atendimento|selecionar robô/i })).not.toBeInTheDocument();
  await screen.findByText('Nenhum pedido encontrado');
});
