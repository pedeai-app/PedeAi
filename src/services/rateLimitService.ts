import { Op, QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import { RateLimitCounter } from '../models/RateLimitCounter';

export interface RateLimitHits {
    totalHits: number;
    resetTime: Date;
}

interface CounterRow {
    totalHits: number;
    resetTime: Date;
}

// Um SQL so, atomico: duas requisicoes juntas nunca leem o mesmo valor e gravam
// o mesmo +1. A linha vencida e reaproveitada aqui mesmo: o CASE recomeca a
// contagem e a janela, entao quem volta depois de vencer nao precisa de limpeza.
// Os dois CASE leem a linha antiga, antes do SET. O relogio e o do banco (now()),
// o mesmo para todos os containers.
const INCREMENT_SQL = `
    INSERT INTO limites_requisicao (chave, contagem, "expiraEm")
    VALUES ($1, 1, now() + $2::double precision * interval '1 millisecond')
    ON CONFLICT (chave) DO UPDATE SET
        contagem = CASE
            WHEN limites_requisicao."expiraEm" <= now() THEN 1
            ELSE limites_requisicao.contagem + 1
        END,
        "expiraEm" = CASE
            WHEN limites_requisicao."expiraEm" <= now() THEN EXCLUDED."expiraEm"
            ELSE limites_requisicao."expiraEm"
        END
    RETURNING contagem AS "totalHits", "expiraEm" AS "resetTime"`;

// Desconta so dentro da janela: na linha vencida o proximo increment ja recomeca do 1.
const DECREMENT_SQL = `
    UPDATE limites_requisicao SET contagem = contagem - 1
    WHERE chave = $1 AND "expiraEm" > now() AND contagem > 0`;

// Contadores dos limitadores sensiveis (issue #47), guardados no Postgres para
// sobreviver ao container dormir e ao deploy. A chave ja chega com o prefixo do
// limitador; quem monta e o PostgresRateLimitStore.
class RateLimitService {
    async increment(key: string, windowMs: number): Promise<RateLimitHits> {
        const [row] = await sequelize.query<CounterRow>(INCREMENT_SQL, {
            bind: [key, windowMs],
            type: QueryTypes.SELECT,
        });
        return { totalHits: Number(row.totalHits), resetTime: new Date(row.resetTime) };
    }

    async decrement(key: string): Promise<void> {
        await sequelize.query(DECREMENT_SQL, { bind: [key] });
    }

    async get(key: string): Promise<RateLimitHits | undefined> {
        const counter = await RateLimitCounter.findOne({
            where: { key, expiresAt: { [Op.gt]: sequelize.fn('now') } },
        });
        return counter ? { totalHits: counter.count, resetTime: counter.expiresAt } : undefined;
    }

    async reset(key: string): Promise<void> {
        await RateLimitCounter.destroy({ where: { key } });
    }

    async resetByPrefix(prefix: string): Promise<void> {
        // left() em vez de LIKE: um "_" no prefixo nao vira curinga.
        await sequelize.query('DELETE FROM limites_requisicao WHERE left(chave, length($1)) = $1', { bind: [prefix] });
    }

    // Linhas de quem nao voltou depois da janela. Usa o indice de expiraEm.
    async deleteExpired(): Promise<number> {
        return RateLimitCounter.destroy({ where: { expiresAt: { [Op.lte]: sequelize.fn('now') } } });
    }
}

export default new RateLimitService();
