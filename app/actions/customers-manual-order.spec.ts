import { requireRole } from '@/lib/session-server';
import { findCustomerByPhone } from '@/lib/customer-records';
import { findCustomerForManualOrder } from './customers';

jest.mock('@/lib/session-server', () => ({ requireRole: jest.fn() }));
jest.mock('@/lib/customer-records', () => ({ findCustomerByPhone: jest.fn() }));
jest.mock('@/lib/postgres', () => ({ pg: {} }));
jest.mock('@/lib/audit', () => ({ logAction: jest.fn() }));

const role = requireRole as jest.MockedFunction<typeof requireRole>;
const lookup = findCustomerByPhone as jest.MockedFunction<typeof findCustomerByPhone>;

beforeEach(() => jest.resetAllMocks());

test('pedido manual usa a loja da sessão e retorna somente o nome', async () => {
    role.mockResolvedValue({ empresaId: 42 } as Awaited<ReturnType<typeof requireRole>>);
    lookup.mockResolvedValue({
        id: 17, nome: 'Pessoa QA', endereco: 'Rua QA', bairro_entrega: 'Centro', cidade: 'Cidade QA',
    });

    await expect(findCustomerForManualOrder('11900000000')).resolves.toEqual({ nome: 'Pessoa QA' });
    expect(role).toHaveBeenCalledWith(['admin', 'gerente', 'atendente', 'cozinheiro']);
    expect(lookup).toHaveBeenCalledWith(42, '11900000000');
});

test('pedido manual sem sessão não consulta fichas', async () => {
    role.mockRejectedValue(new Error('Não autorizado'));
    await expect(findCustomerForManualOrder('11900000000')).rejects.toThrow('Não autorizado');
    expect(lookup).not.toHaveBeenCalled();
});
