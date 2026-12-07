import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { upsertCustomer } from '@/app/actions/customers';
import { CustomerUpsertSchema } from '@/lib/validations';
import RegisterCustomerModal from './register-customer-modal';

jest.unmock('@/lib/validations');
jest.mock('@/app/actions/customers', () => ({ upsertCustomer: jest.fn() }));
jest.mock('@/components/ui/morphing-infinity', () => ({ MorphingInfinity: () => null }));

test('envia o formulário mesmo com o nome em branco e mantém o telefone do pedido', async () => {
    const onSuccess = jest.fn();
    const onClose = jest.fn();
    const phone = '+55 (11) 90000-0400';
    jest.mocked(upsertCustomer).mockImplementationOnce(async data => {
        expect(CustomerUpsertSchema.parse(data)).toMatchObject({ telefone: phone, nome: undefined });
        return { success: true };
    });
    render(<RegisterCustomerModal isOpen onSuccess={onSuccess} onClose={onClose} order={{ telefone_cliente: phone }} />);

    expect(screen.getByRole('textbox', { name: 'Nome do Cliente (Opcional)' })).toHaveValue('');
    expect(screen.getByRole('textbox', { name: 'WhatsApp / Telefone' })).toHaveValue(phone);
    fireEvent.click(screen.getByRole('button', { name: 'Finalizar Registro' }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
});
