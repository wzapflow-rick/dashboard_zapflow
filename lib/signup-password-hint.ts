const passwordSegments = new Intl.Segmenter('pt-BR', { granularity: 'grapheme' });

declare const maskedSignupPassword: unique symbol;
export type SignupPasswordHint = string & { readonly [maskedSignupPassword]: true };

export function getSignupPasswordHint(password: string): SignupPasswordHint | null {
    const characters = Array.from(passwordSegments.segment(password), ({ segment }) => segment);
    // Nunca mostrar a senha inteira, nem usar o comprimento real na máscara.
    if (characters.length <= 2) return null;
    const suffix = characters.slice(-2).join('');
    // Não inserir quebras, controles ou delimitadores de formatação no WhatsApp.
    if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}`]/u.test(suffix) || suffix.trim() !== suffix) return null;
    return `******${suffix}` as SignupPasswordHint;
}
