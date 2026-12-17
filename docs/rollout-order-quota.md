# Cotas de pedidos: ativação controlada

Não ativar as flags antes de completar e validar o fluxo de assinatura direta Start, além da renovação com credenciais de teste. Nada desta branch habilita uma loja legada por padrão.

- A cota limita pedidos do ZapFlash. A recepção de pedidos já aceitos em serviço externo (iFood) permanece ativa e fora do contador.
- O ciclo novo começa no primeiro evento entre atingir a cota confirmada ou expirar o período do anterior, nunca antes da aprovação do Pix para renovação. Pix pendente não antecipa um ciclo.
- A confirmação financeira é obtida em consulta autenticada ao Mercado Pago; notificações duplicadas não recriam a cota. Registros que exigem conciliação não ativam um ciclo. O Pix é avulso, sem cobrança automática.
- Quem se cadastrou no fluxo anterior permanece nas condições anteriores. Só o novo cadastro Parceria com ambas as flags ativas entra no novo fluxo. O histórico continua acessível após o vencimento.
- Instalar primeiro o schema em banco isolado, na ordem `scripts/order-quota.sql`, `scripts/order-quota-payment-intents.sql`. A instalação em produção deve ser feita pelo responsável pelo pgAdmin, após a validação. O primeiro script contém DDL e um índice na tabela de pedidos: verificar tempo e travas em uma cópia representativa.
- `ZAPFLASH_ORDER_QUOTA_ENABLED` e `ZAPFLASH_QUOTA_PIX_ENABLED` só podem ser ligados juntos depois dos testes. Não desligar as flags em produção depois de haver adesões sem um plano de continuação que preserve o acesso e os ciclos já pagos. Flag de aplicação não revoga o trigger para lojas já inscritas.
- Faltam testar: PostgreSQL com requisições simultâneas, classificação completa dos estados/canais e pagamento aprovado depois do cancelamento; checkout isolado do Mercado Pago, casos com conta pronta e sem CPF adicional, webhook e dashboard; contratação direta de Start pelo site; rollback. Não publicar a landing page antes.
