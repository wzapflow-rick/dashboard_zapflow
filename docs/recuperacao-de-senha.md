# Recuperação da senha do ZapFlash

- Execute `scripts/011_recuperacao_senha.sql` no PostgreSQL **antes** da publicação. A versão de senha é usada pela validação da sessão da loja.
- Configure `RESEND_API_KEY`, `PASSWORD_RESET_FROM` (remetente do domínio verificado no Resend) e `PASSWORD_RESET_ORIGIN` (origem canônica HTTPS do painel, sem caminho). Não coloque chaves no código. Mantenha o rastreamento de cliques desativado no domínio remetente.
- O fluxo é exclusivo da conta da loja. A própria loja administra as senhas da equipe no painel. Endereços não cadastrados ou ambíguos não recebem link.
- Após configurar, em homologação, solicite por um e-mail de teste e confirme entrega, troca, novo login e expiração da sessão anterior. Não teste com contas de clientes.
- Os links só valem por 30 minutos, são de uso único e o token é armazenado apenas como hash. A troca revoga a versão anterior da sessão da loja. A configuração do Resend não é necessária para usar um link já emitido.
