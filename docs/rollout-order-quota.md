# Cotas de pedidos: ativação controlada

Não ativar as flags antes de validar a contratação direta Start e a renovação com credenciais de teste. Nada desta branch habilita uma loja legada por padrão.

- A cota limita pedidos do ZapFlash. A recepção de pedidos já aceitos em serviço externo (iFood) permanece ativa e fora do contador.
- O ciclo novo começa no primeiro evento entre atingir a cota confirmada ou expirar o período do anterior, nunca antes da aprovação do Pix para renovação. Pix pendente não antecipa um ciclo.
- A confirmação financeira é obtida em consulta autenticada ao Mercado Pago; notificações duplicadas não recriam a cota. Registros que exigem conciliação não ativam um ciclo. O Pix é avulso, sem cobrança automática.
- Quem se cadastrou no fluxo anterior permanece nas condições anteriores. Novos cadastros Parceria e Start só entram com as flags de cota/Pix ativas; o Start direto exige também `ZAPFLASH_QUOTA_START_ENABLED`. O histórico continua acessível após o vencimento.
- Instalar primeiro o schema em banco isolado, na ordem `scripts/order-quota.sql`, `scripts/order-quota-payment-intents.sql`. A instalação em produção deve ser feita pelo responsável pelo pgAdmin, após a validação. O primeiro script contém DDL e um índice na tabela de pedidos: verificar tempo e travas em uma cópia representativa.
- `ZAPFLASH_ORDER_QUOTA_ENABLED` e `ZAPFLASH_QUOTA_PIX_ENABLED` só podem ser ligados juntos depois dos testes. Não desligar as flags em produção depois de haver adesões sem um plano de continuação que preserve o acesso e os ciclos já pagos. Flag de aplicação não revoga o trigger para lojas já inscritas.
- Uma aprovação tardia de pedido que continua cancelado não recoloca a vaga na cota. Se já contou antes do cancelamento, o registro permanece. No Start, uma aprovação tardia verificada registra `late_approved_at`, sem provisionar conta. Enquanto não conciliada, impede emitir outro Pix para o e-mail. Não estorne automaticamente e não preencha `late_reconciled_at` antes de concluir a conciliação.
- Faltam testar: classificação completa dos estados/canais; checkout isolado do Mercado Pago, casos com conta pronta e sem CPF adicional, webhook e dashboard; validação ponta a ponta da contratação direta do Start no ambiente isolado; rollback. Não publicar a landing page antes.

## Pix no ambiente do provedor

- O projeto existente compartilha variáveis sensíveis de pagamento entre Preview e Production. Não reutilize essas variáveis para testar. Confirme a origem da credencial na aba **Credenciais de teste** de uma aplicação separada do Mercado Pago. Não coloque chaves no chat, no repositório, em logs ou em uma variável compartilhada com Production.
- O teste local `node tests/mercadopago-quota-pix-sandbox.mjs` usa respostas simuladas. `node scripts/mercadopago-quota-pix-sandbox.mjs` não faz nenhuma requisição por padrão. Para a verificação externa, use um segredo separado e o modo explicitamente habilitado. O script aceita somente credencial independente do tipo `TEST-`, verifica `live_mode=false`, não registra o QR e não dispara webhook da aplicação. Não use o prefixo `APP_USR` para inferir o ambiente: o mesmo prefixo pode servir para teste ou produção. Não há credencial de teste configurada neste projeto.
- A [prova da Payments API](https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/integration-test/test-payment-flow) é criação e leitura de Pix de teste pendente. Não copie o QR para um banco. A aprovação realista do webhook, erro de valor e idempotência permanecem testes simulados; a aprovação automática da [API Orders](https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/integration-test/pix) é um fluxo diferente e não prova a aprovação na API usada aqui.

## Cadastro direto do Start

O detector da nova opção é obrigatório para todos os caminhos públicos de checkout Start. O Pix custa R$ 79,90, sem autorização automática de renovação. A conta e o ciclo são criados na mesma transação depois de consulta autenticada ao provedor e da comparação de ID, referência, moeda, valor e data. A loja usa o e-mail e a senha definidos no cadastro para entrar.

O terceiro script da instalação é `scripts/quota-start-acquisition.sql`. Antes de qualquer SQL de escrita, examine apenas o número agregado de e-mails normalizados que hoje aparecem em mais de uma empresa (não liste endereços). A restrição proposta é global: se houver duplicidade ou se o produto permitir e-mail compartilhado, não aplique esse índice; confirme a política de identidade e implemente uma alternativa isolada. Não exclua e não mescle cadastros automaticamente.

- Enquanto Preview compartilhar chaves com Produção, os novos botões de Pix da aplicação são bloqueados por `VERCEL_ENV` fora de Production, mesmo se as flags forem ligadas por engano. Use o script isolado com a chave de teste dedicada. Para validar o checkout inteiro no mesmo Preview, antes configure integração, banco e callback exclusivos de teste, e implemente um seletor de credenciais que falhe fechado e nunca recorra ao token compartilhado.
