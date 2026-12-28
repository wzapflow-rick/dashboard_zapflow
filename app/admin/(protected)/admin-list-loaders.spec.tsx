import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import EmpresasPage from './empresas/page';
import AssinaturasPage from './assinaturas/page';
import { getEmpresas, getAssinaturas } from '@/app/actions/admin';

jest.mock('@/app/actions/admin', () => ({
  getEmpresas: jest.fn(),
  getAssinaturas: jest.fn(),
}));
jest.mock('@/components/management/qr-code-generator', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/image-utils', () => ({ isValidImageFile: jest.fn(), processImage: jest.fn() }));
jest.mock('next/dynamic', () => ({ __esModule: true, default: () => () => null }));

const pagination = {page: 1, limit: 20, total: 1, totalPages: 1};
const expiry = '2030-12-28T00:00:00Z';

beforeEach(() => { jest.resetAllMocks(); });

test('Empresas não exibe falso vazio quando a leitura falha e permite tentar novamente', async () => {
  jest.mocked(getEmpresas).mockResolvedValueOnce({success:false, error:'Falha'}).mockResolvedValueOnce({
    success:true, empresas:[{id:1,nome_fantasia:'Loja de teste QA',assinatura_status:'authorized',assinatura_valor:'0',data_proxima_cobranca:expiry,plano_exibicao:'parceria'}],pagination
  });
  render(<EmpresasPage />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar as empresas');
  expect(screen.queryByText('Nenhuma empresa encontrada')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Tentar novamente'}));
  await waitFor(() => expect(screen.getAllByText('Loja de teste QA').length).toBeGreaterThan(0));
  expect(screen.getAllByText('Em teste').length).toBeGreaterThan(0);
  expect(screen.getAllByText('parceria').length).toBeGreaterThan(0);
});

test('Assinaturas encerra carregamento mesmo se a chamada rejeitar e apresenta o status real', async () => {
  jest.mocked(getAssinaturas).mockRejectedValueOnce(new Error('Rede')).mockResolvedValueOnce({
    success:true, assinaturas:[{id:2,empresa_id:2,nome_fantasia:'Loja pausada',status:'paused',valor:'29.90',data_proxima_cobranca:expiry,plano:'pcr',plano_exibicao:'parceria'}],pagination
  });
  render(<AssinaturasPage />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar as assinaturas');
  expect(screen.queryByText('Nenhuma assinatura encontrada')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Tentar novamente'}));
  await waitFor(() => expect(screen.getAllByText('Loja pausada').length).toBeGreaterThan(0));
  expect(screen.getAllByText('Pausada').length).toBeGreaterThan(0);
  expect(screen.queryByText('Cancelada')).not.toBeInTheDocument();
});
