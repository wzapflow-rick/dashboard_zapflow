// O schema original grava ISO/UTC em TIMESTAMP sem fuso. Em bases com
// TIMESTAMPTZ o valor já representa o instante do pedido.
export const ORDER_CREATED_INSTANT = `(CASE WHEN pg_typeof(criado_em) = 'timestamp without time zone'::regtype
    THEN criado_em::timestamp AT TIME ZONE 'UTC'
    ELSE criado_em::timestamptz END)`;

export const ORDER_DAY_IN_BRASILIA = `(${ORDER_CREATED_INSTANT} AT TIME ZONE 'America/Sao_Paulo')::date`;
