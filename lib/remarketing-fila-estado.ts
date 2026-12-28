/** Erros com este prefixo são os únicos cujo não-envio foi comprovado. */
export const NAO_ENVIADA_PREFIX = 'Não enviada: ';
export const ENVIO_INCERTO = 'Envio sem confirmação. Confira a conversa no WhatsApp antes de qualquer novo disparo.';

/** Erros legados podem ter sido gravados após o envio: por segurança, não repetir. */
export function podeTentarEnvio(item: {
  status: string;
  tentativas?: number | null;
  erro?: string | null;
  enviado_em?: string | Date | null;
}): boolean {
  if (item.enviado_em) return false;
  if (item.status !== 'pendente' && item.status !== 'erro') return false;
  return (item.status === 'pendente' && (item.tentativas ?? 0) === 0)
    || !!item.erro?.startsWith(NAO_ENVIADA_PREFIX);
}

export function precisaRevisarEnvio(item: Parameters<typeof podeTentarEnvio>[0]): boolean {
  return item.status === 'enviando' || (
    (item.status === 'pendente' || item.status === 'erro') && !podeTentarEnvio(item)
  );
}
