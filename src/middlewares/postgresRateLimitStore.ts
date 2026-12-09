import type { ClientRateLimitInfo, Options, Store } from "express-rate-limit";
import rateLimitService from "../services/rateLimitService";

// Uma em cada cem contagens apaga as linhas vencidas. Sem cron: o container dorme,
// e um agendador a mais acordaria o Neon so para limpar. Quem volta depois da
// janela nem precisa disso (o increment reaproveita a linha); a limpeza e para
// quem nunca volta, e o indice de expiraEm deixa o DELETE barato.
export const CLEANUP_PROBABILITY = 0.01;

/**
 * Store do express-rate-limit no Postgres (issue #47): o contador sobrevive ao
 * container dormir e ao deploy. So para os limitadores sensiveis, cujas rotas ja
 * consultam o banco; o limite geral por IP segue na memoria.
 *
 * Cada limitador tem a sua instancia, com prefixo proprio na chave: o mesmo IP no
 * login e no cadastro conta em linhas separadas. O limitador deve usar
 * `passOnStoreError: true`: banco fora deixa a requisicao passar, com log, em vez
 * de derrubar o login junto.
 */
export class PostgresRateLimitStore implements Store {
    // Linha no banco: duas instancias com o mesmo prefixo dividem o contador.
    readonly localKeys = false;

    private windowMs = 0;

    constructor(
        readonly prefix: string,
        private readonly cleanupProbability = CLEANUP_PROBABILITY,
    ) {}

    init(options: Options): void {
        this.windowMs = options.windowMs;
    }

    async get(key: string): Promise<ClientRateLimitInfo | undefined> {
        return rateLimitService.get(this.prefix + key);
    }

    async increment(key: string): Promise<ClientRateLimitInfo> {
        const hits = await rateLimitService.increment(this.prefix + key, this.windowMs);
        if (Math.random() < this.cleanupProbability) {
            await this.deleteExpired();
        }
        return hits;
    }

    // O express-rate-limit chama o decrement (skipSuccessfulRequests do login) sem
    // esperar nem tratar o erro: uma rejeicao aqui viraria unhandledRejection e
    // derrubaria o processo. Falhou, perde-se o desconto e fica o log.
    async decrement(key: string): Promise<void> {
        try {
            await rateLimitService.decrement(this.prefix + key);
        } catch (error) {
            console.error("Falha ao descontar o limite de requisicoes:", error);
        }
    }

    async resetKey(key: string): Promise<void> {
        await rateLimitService.reset(this.prefix + key);
    }

    async resetAll(): Promise<void> {
        await rateLimitService.resetByPrefix(this.prefix);
    }

    // A limpeza e acessoria: se falhar, a contagem ja feita vale do mesmo jeito.
    private async deleteExpired(): Promise<void> {
        try {
            await rateLimitService.deleteExpired();
        } catch (error) {
            console.error("Falha ao limpar limites de requisicao vencidos:", error);
        }
    }
}

/**
 * Store dos limitadores sensiveis. A suite sem banco (`npm test`) liga
 * `RATE_LIMIT_STORE=memory` para eles voltarem ao MemoryStore padrao; em qualquer
 * outro caso, Postgres.
 */
export function persistentStore(prefix: string): Store | undefined {
    if (process.env.RATE_LIMIT_STORE === "memory") {
        return undefined;
    }
    return new PostgresRateLimitStore(prefix);
}
