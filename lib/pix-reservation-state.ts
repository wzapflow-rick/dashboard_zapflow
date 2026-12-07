export const PIX_NOT_SUBMITTED = 'pix_nao_iniciado';
export const PIX_CREATION_PENDING = 'pix_envio_iniciado';

// O snapshot da receita permanece no pedido; estes estados apenas controlam
// se a reserva da cobrança atual conta no estoque disponível.
export const PIX_RESERVATION_RELEASED = 'pix_reserva_liberada';
export const PIX_RESERVATION_RENEWING = 'pix_reserva_renovando';

export function pixAttemptCannotApprove(status: string | null | undefined) {
  return status === PIX_RESERVATION_RELEASED || status === PIX_RESERVATION_RENEWING;
}
