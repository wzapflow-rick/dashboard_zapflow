export const DELIVERY_REVIEW_LABELS = {
    comissao_ausente: 'Comissão não registrada ou inválida.',
    registro_duplicado: 'Há mais de um registro de entrega para este pedido.',
    comissao_diaria_legada: 'Há uma quitação antiga do dia, sem vínculo com este pedido.',
    acerto_legado: 'Há um acerto antigo que não identifica quais pedidos foram pagos.',
} as const;

export type DeliveryReviewReason = keyof typeof DELIVERY_REVIEW_LABELS;

export interface DeliveryForReview {
    pedido_id: number;
    dia: string;
    motivos: DeliveryReviewReason[];
}
