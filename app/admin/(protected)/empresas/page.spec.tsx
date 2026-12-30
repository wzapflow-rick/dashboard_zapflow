import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getEmpresas, updateEmpresa } from '@/app/actions/admin';
import EmpresasAdminPage from './page';

jest.mock('@/app/actions/admin', () => ({
  getEmpresas: jest.fn(), updateEmpresa: jest.fn(),
  createEmpresa: jest.fn(), uploadCompanyBrandAssetForAdmin: jest.fn(),
  concederTrialGratuito: jest.fn(), deleteEmpresa: jest.fn(),
}));
jest.mock('@/components/management/qr-code-generator', () => () => null);
jest.mock('next/dynamic', () => () => () => null);

const company = {
  id: 71, nome_fantasia: 'Loja QA', slug: 'loja-qa',
  email: 'qa@example.invalid', assinatura_status: 'authorized',
};
const canonical = '11987654321';
const legacy = '11987654322';
const whatsapp = '11987654323';

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(updateEmpresa).mockResolvedValue({ success: true } as never);
});

async function openEdit(phones: Record<string, string | null>) {
  jest.mocked(getEmpresas).mockResolvedValue({
    success: true, empresas: [{ ...company, ...phones }], pagination: null,
  } as never);
  render(<EmpresasAdminPage />);
  fireEvent.click(await screen.findByTitle('Editar'));
  expect(screen.getByText('Editar Empresa')).toBeInTheDocument();
}

test('telefone_loja hidrata edição e é preservado ao alterar outro campo', async () => {
  await openEdit({ telefone_loja: canonical, telefone: legacy, whatsapp });
  expect(screen.getByDisplayValue(canonical)).toBeInTheDocument();
  fireEvent.change(screen.getByDisplayValue(company.email), { target: { value: 'novo@example.invalid' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(updateEmpresa).toHaveBeenCalledWith(71, expect.objectContaining({
    email: 'novo@example.invalid', telefone: canonical,
  })));
});

test('registro com apenas telefone_loja exibe o número cadastrado', async () => {
  await openEdit({ telefone_loja: canonical });
  expect(screen.getByDisplayValue(canonical)).toBeInTheDocument();
});

test.each([
  { telefone_loja: null, telefone: legacy, whatsapp },
  { telefone_loja: '', telefone: '', whatsapp },
])('campos históricos são usados quando o canônico está ausente: %j', async (phones) => {
  await openEdit(phones);
  expect(screen.getByDisplayValue(phones.telefone || whatsapp)).toBeInTheDocument();
});

test('alteração explícita do telefone continua sendo salva', async () => {
  await openEdit({ telefone_loja: canonical });
  fireEvent.change(screen.getByDisplayValue(canonical), { target: { value: legacy } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(updateEmpresa).toHaveBeenCalledWith(71, expect.objectContaining({ telefone: legacy })));
});
