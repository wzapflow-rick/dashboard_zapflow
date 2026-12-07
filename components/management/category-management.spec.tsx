import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { deleteCategory, getCategories } from '@/app/actions/products';
import { toast } from 'sonner';
import CategoryManagement from './category-management';

jest.mock('@/app/actions/products', () => ({
  getCategories: jest.fn(), upsertCategory: jest.fn(), deleteCategory: jest.fn(),
}));
jest.mock('@/components/ui/morphing-infinity', () => ({ MorphingInfinity: () => null }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock('motion/react', () => ({ AnimatePresence: ({ children }: React.PropsWithChildren) => children, motion: {} }));

test('lista mantém categoria quando há produtos e orienta mover os itens antes de excluir', async () => {
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
  jest.mocked(getCategories).mockResolvedValue([{ id: 1, nome: 'Lanches QA', empresa_id: 1 }]);
  jest.mocked(deleteCategory).mockResolvedValue({
    success: false, count: 2, message: 'Esta categoria tem 2 produtos vinculados. Mova os produtos para outra categoria antes de excluir.',
  });
  try {
    render(<CategoryManagement />);
    fireEvent.click(await screen.findByRole('button', { name: 'Excluir Lanches QA' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('2 produtos vinculados')));
    expect(screen.getByText('Lanches QA')).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  } finally {
    confirm.mockRestore();
  }
});
