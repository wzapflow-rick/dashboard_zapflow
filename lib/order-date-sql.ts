// O schema original grava ISO/UTC em TIMESTAMP sem fuso. Em bases com
// TIMESTAMPTZ o valor já representa o instante do pedido.
export const ORDER_CREATED_INSTANT = `(CASE WHEN pg_typeof(criado_em) = 'timestamp without time zone'::regtype
    THEN criado_em::timestamp AT TIME ZONE 'UTC'
    ELSE criado_em::timestamptz END)`;

export const ORDER_DAY_IN_BRASILIA = `(${ORDER_CREATED_INSTANT} AT TIME ZONE 'America/Sao_Paulo')::date`;

// Retenção visual de quatro dias: um agendamento futuro não envelhece antes
// do horário combinado. Não altera status nem exclui registros.
export const EXPEDITION_ORDER_IS_OLD = `(CASE
    WHEN tipo_entrega = 'mesa' AND status NOT IN ('finalizado', 'cancelado') THEN FALSE
    ELSE COALESCE(
      GREATEST(${ORDER_CREATED_INSTANT}, data_agendamento AT TIME ZONE 'America/Sao_Paulo')
        <= CURRENT_TIMESTAMP - INTERVAL '96 hours', FALSE)
    END)`;
