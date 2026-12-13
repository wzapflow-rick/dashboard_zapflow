const mockPg = {
  raw: jest.fn(),
  findOne: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  delete: jest.fn(),
};

jest.mock('@/lib/postgres', () => ({ pg: mockPg }));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));
jest.mock('@/lib/session-server', () => ({ getMe: jest.fn(), requireAdmin: jest.fn() }));
jest.unmock('@/lib/validations');
jest.mock('@/lib/audit', () => ({ logAction: jest.fn().mockResolvedValue(undefined) }));

import { deleteCoupon, getCoupons, upsertCoupon, validateCoupon } from './coupons';
import { getMe, requireAdmin } from '@/lib/session-server';
import { logAction } from '@/lib/audit';
import { revalidatePath } from 'next/cache';

describe('Coupon Actions', () => {
  const mockUser = { empresaId: 1 };
  const mockCoupon = {
    id: 1,
    codigo: 'PROMO20',
    tipo: 'percentual' as const,
    valor: 20,
    valor_minimo_pedido: 50,
    limite_uso: 100,
    usos_atuais: 0,
    ativo: true,
    empresa_id: 1,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (getMe as jest.Mock).mockResolvedValue(mockUser);
    (requireAdmin as jest.Mock).mockResolvedValue(mockUser);
  });

  it('returns coupons when found', async () => {
    mockPg.raw.mockResolvedValue([{ ...mockCoupon, valor: "20", valor_minimo_pedido: "50" }]);
    await expect(getCoupons()).resolves.toEqual([mockCoupon]);
  });

  it('returns an empty list when no coupons exist', async () => {
    mockPg.raw.mockResolvedValue([]);
    await expect(getCoupons()).resolves.toEqual([]);
  });

  it('returns an empty list when the user is unauthenticated', async () => {
    (getMe as jest.Mock).mockResolvedValue(null);
    await expect(getCoupons()).resolves.toEqual([]);
  });

  it('validates a valid coupon', async () => {
    mockPg.raw.mockResolvedValue([{ ...mockCoupon, data_inicio: '2024-01-01', data_fim: '2099-12-31' }]);
    const result = await validateCoupon('PROMO20', 200);
    expect(result.valid).toBe(true);
    expect(result.cupom).toMatchObject({ desconto: 40 });
  });

  it('rejects an expired coupon', async () => {
    mockPg.raw.mockResolvedValue([{ ...mockCoupon, data_inicio: '2023-01-01', data_fim: '2023-12-31' }]);
    await expect(validateCoupon('PROMO20', 200)).resolves.toMatchObject({
      valid: false,
      error: expect.stringContaining('expirou'),
    });
  });

  it('rejects a coupon below the minimum order value', async () => {
    mockPg.raw.mockResolvedValue([{ ...mockCoupon, valor_minimo_pedido: 100 }]);
    await expect(validateCoupon('PROMO20', 50)).resolves.toMatchObject({
      valid: false,
      error: expect.stringContaining('mínimo'),
    });
  });

  it('rejects a coupon at its usage limit', async () => {
    mockPg.raw.mockResolvedValue([{ ...mockCoupon, limite_uso: 10, usos_atuais: 10 }]);
    await expect(validateCoupon('PROMO20', 200)).resolves.toMatchObject({
      valid: false,
      error: expect.stringContaining('Limite'),
    });
  });

  it('rejects an unknown coupon', async () => {
    mockPg.raw.mockResolvedValue([]);
    await expect(validateCoupon('INVALID', 200)).resolves.toMatchObject({
      valid: false,
      error: expect.stringContaining('não encontrado'),
    });
  });

  it('creates a new coupon', async () => {
    mockPg.findOne.mockResolvedValue(null);
    mockPg.create.mockResolvedValue({ id: 1 });
    const result = await upsertCoupon({ codigo: 'NEWPROMO', tipo: 'percentual', valor: 15 });
    expect(result.success).toBe(true);
    expect(mockPg.create).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      data_inicio: null, data_fim: null, limite_uso: null,
    }));
  });

  it.each([
    [{ valor: '100.01' }, '100%'],
    [{ id: 2, data_inicio: '2026-12-12', data_fim: '2026-12-11' }, 'anterior'],
    [{ data_inicio: '2027-02-29' }, 'data válida'],
    [{ data_fim: '2026-12-12T00:00:00Z' }, 'data válida'],
  ] as const)('rejects invalid coupon details before any write (%j)', async (overrides, message) => {
    await expect(upsertCoupon({ codigo: 'PROMO', tipo: 'percentual', valor: 20, ...overrides })).resolves
      .toMatchObject({ success: false, error: expect.stringContaining(message) });
    expect(mockPg.findOne).not.toHaveBeenCalled();
    expect(mockPg.create).not.toHaveBeenCalled();
    expect(mockPg.raw).not.toHaveBeenCalled();
    expect(mockPg.update).not.toHaveBeenCalled();
  });

  it('allows a fixed discount above R$ 100 without a validity period', async () => {
    mockPg.findOne.mockResolvedValue(null);
    await expect(upsertCoupon({
      codigo: 'PROMO', tipo: 'valor_fixo', valor: 125.50, data_inicio: '   ', data_fim: null,
    })).resolves.toMatchObject({ success: true });
    expect(mockPg.create).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      valor: 125.50, data_inicio: null, data_fim: null, limite_uso: null,
    }));
  });

  it('edits a coupon in the session store and preserves its usage counter', async () => {
    mockPg.findOne.mockResolvedValue(mockCoupon);
    mockPg.raw.mockResolvedValue([{ ...mockCoupon, valor: 30, usos_atuais: 7 }]);
    await expect(upsertCoupon({ id: '1', codigo: 'PROMO20', tipo: 'percentual', valor: 30, usos_atuais: 0 }))
      .resolves.toMatchObject({ success: true, data: { valor: 30, usos_atuais: 7 } });
    const [sql, args] = mockPg.raw.mock.calls[0];
    expect(sql).toMatch(/WHERE id = \$9 AND empresa_id = \$10/);
    expect(sql.split('WHERE')[0]).not.toMatch(/empresa_id|usos_atuais/);
    expect(args).toEqual(['PROMO20', 'percentual', 30, 0, null, null, null, true, 1, mockUser.empresaId]);
    expect(logAction).toHaveBeenCalledWith('UPDATE_CUPOM', expect.any(String));
    expect(mockPg.update).not.toHaveBeenCalled();
  });

  it('does not create or log anything when the scoped edit returns no row', async () => {
    mockPg.findOne.mockResolvedValue(null);
    mockPg.raw.mockResolvedValue([]);
    await expect(upsertCoupon({ id: 18, codigo: 'PROMO20', tipo: 'percentual', valor: 30 }))
      .resolves.toEqual({ success: false, error: 'Cupom não encontrado' });
    expect(mockPg.create).not.toHaveBeenCalled();
    expect(logAction).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('continues to reject a duplicate code within the session store', async () => {
    mockPg.findOne.mockResolvedValue(mockCoupon);
    await expect(upsertCoupon({ id: 2, codigo: 'PROMO20', tipo: 'percentual', valor: 30 }))
      .resolves.toEqual({ success: false, error: 'Já existe um cupom com este código' });
    expect(mockPg.raw).not.toHaveBeenCalled();
  });

  it('rejects an invalid coupon ID without falling back to creation', async () => {
    await expect(upsertCoupon({ id: '', codigo: 'PROMO20', tipo: 'percentual', valor: 30 }))
      .resolves.toEqual({ success: false, error: 'Cupom inválido' });
    expect(mockPg.findOne).not.toHaveBeenCalled();
    expect(mockPg.create).not.toHaveBeenCalled();
  });

  it('deletes a coupon in the session store', async () => {
    mockPg.raw.mockResolvedValue([{ id: 1 }]);
    await expect(deleteCoupon(1)).resolves.toEqual({ success: true });
    expect(mockPg.raw).toHaveBeenCalledWith(expect.stringMatching(/WHERE id = \$1 AND empresa_id = \$2/), [1, mockUser.empresaId]);
    expect(mockPg.delete).not.toHaveBeenCalled();
    expect(logAction).toHaveBeenCalledWith('DELETE_CUPOM', expect.any(String));
  });

  it('does not report success when the scoped delete returns no row', async () => {
    mockPg.raw.mockResolvedValue([]);
    await expect(deleteCoupon(18)).rejects.toThrow('Cupom não encontrado');
    expect(logAction).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
