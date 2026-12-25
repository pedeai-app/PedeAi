// Escopo de um token de API (ADR-0003). OPERATIONS_WRITE ainda nao e criado; o valor
// de escrita ja nasce no enum porque acrescentar rotulo a um ENUM do Postgres depois
// exige ALTER TYPE fora de transacao.
export enum ApiTokenScope {
    READ_ONLY = 'READ_ONLY',
    OPERATIONS_WRITE = 'OPERATIONS_WRITE',
    // Credencial do PDV: so alcanca /pos.
    POS_SYNC = 'POS_SYNC',
}
