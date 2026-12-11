import { getSignupPasswordHint } from './signup-password-hint';

test.each([
    ['quatroABC7@', '******7@'],
    ['outra-senha-bem-mais-longa7@', '******7@'],
    ['senha123é😀', '******é😀'],
    ['segredo-e\u0301A', '******e\u0301A'],
    ['😀😀', null],
    ['segredo\nX', null],
    ['segredo`X', null],
    ['segredo X ', null],
])('gera só uma dica de senha quando o final pode ser mostrado', (password, hint) => {
    expect(getSignupPasswordHint(password)).toBe(hint);
});
