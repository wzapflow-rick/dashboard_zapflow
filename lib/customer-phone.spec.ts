import { customerPhoneIdentity } from './customer-phone';

test('distingue o DDI 55 do DDD 55 e aceita formatos nacionais e internacionais', () => {
    const national = customerPhoneIdentity('(55) 91234-5678');
    expect(national).toMatchObject({ stored: '55912345678', alternate: '5555912345678' });
    expect(customerPhoneIdentity('+55 (55) 91234-5678')).toEqual(national);
    expect(customerPhoneIdentity('55 55 91234 5678')).toEqual(national);
});

test('país diferente, telefone sem DDD e valores de teste não viram a mesma ficha', () => {
    expect(customerPhoneIdentity('+1 1991234567')?.key).not.toBe(customerPhoneIdentity('11991234567')?.key);
    expect(customerPhoneIdentity('91234-5678')).toBeNull();
    expect(customerPhoneIdentity('00000000000')).toBeNull();
    expect(customerPhoneIdentity('11 91234-5678 ramal 23')).toBeNull();
});
