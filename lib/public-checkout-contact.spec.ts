import { normalizeCheckoutPhone, splitCheckoutAddress, validateCheckoutAddress, validateCheckoutContact } from './public-checkout-contact';

test.each([
  ['(11) 91234-5678', '11912345678'],
  ['+55 (79) 91234-5678', '79912345678'],
  ['552132345678', '2132345678'],
  ['(55) 3123-4567', '5531234567'],
  [' (11) 3234-5678 ', '1132345678'],
])('aceita e normaliza telefone de teste no formato %s', (input, expected) => {
  expect(normalizeCheckoutPhone(input)).toBe(expected);
});

test.each(['1', '', '00123456789', '23123456789', '11123456789', '91234-5678', '+1 11912345678', '+55 1191234567x8', '+55 (11) 9123', null])(
  'rejeita contato incompleto ou inválido: %s', input => {
    expect(normalizeCheckoutPhone(input)).toBeNull();
  },
);

test.each([
  ['Rua 25 de Março, 55-A, Apt 4', { logradouro: 'Rua 25 de Março', numero: '55-A', complemento: 'Apt 4' }],
  ['Rua da Fonte 44, casa 2', { logradouro: 'Rua da Fonte', numero: '44', complemento: 'casa 2' }],
  ['Estrada Santa Isabel s/n', { logradouro: 'Estrada Santa Isabel', numero: 's/n', complemento: '' }],
  ['Rua de Teste, N° 20', { logradouro: 'Rua de Teste', numero: '20', complemento: '' }],
])('lê endereço de teste já cadastrado %s', (input, expected) => {
  expect(splitCheckoutAddress(input)).toEqual(expected);
});

test('nome de via com número não substitui o número da casa', () => {
  expect(validateCheckoutAddress('Centro', splitCheckoutAddress('Rua 25 de Março'))).toMatchObject({
    ok: false, field: 'numero',
  });
  expect(validateCheckoutAddress('Centro', splitCheckoutAddress('Rua 3'))).toMatchObject({
    ok: false, field: 'numero',
  });
});

test('retirada exige contato, sem exigir endereço', () => {
  expect(validateCheckoutContact('(11) 3234-5678', 'retirada')).toEqual({ ok: true, telefone: '1132345678' });
  expect(validateCheckoutContact('1', 'retirada')).toMatchObject({ ok: false, field: 'telefone' });
});

test('s/n com complemento e endereço rodoviário com km são válidos', () => {
  expect(validateCheckoutAddress('Zona Rural', {
    logradouro: 'Estrada das Flores', numero: 'sem número', complemento: 'portão azul',
  })).toEqual({ ok: true, bairro: 'Zona Rural', endereco: 'Estrada das Flores, s/n, portão azul' });
  const rural = { logradouro: 'Rodovia BR-101', numero: 'km 15,5', complemento: '' };
  expect(validateCheckoutAddress('Zona Rural', rural)).toMatchObject({ ok: true, endereco: 'Rodovia BR-101, km 15.5' });
  expect(splitCheckoutAddress('Rodovia BR-101, km 15.5').numero).toBe('km 15.5');
});
