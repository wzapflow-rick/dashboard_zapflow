/** Mantém a leitura compatível com configurações de saudação antigas. */
export function isSavedBotGreetingActive(config: Record<string, unknown>): boolean {
    const active = config.bot_ativo ?? config['Bot Ativo'] ?? config['bot ativo'] ?? config.Bot_Ativo ?? config.ativo ?? true;
    return active === true || active === 'true' || active === 1 || active === '1';
}
