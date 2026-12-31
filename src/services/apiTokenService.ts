import { randomBytes } from 'crypto';
import { Op, Transaction } from 'sequelize';
import { sequelize } from '../config/database';
import { ApiToken } from '../models/ApiToken';
import { Customer } from '../models/Customer';
import { ApiTokenScope } from '../enum/ApiTokenScope';
import { AuditAction } from '../enum/AuditAction';
import { CustomerStatus } from '../enum/CustomerStatus';
import { Role } from '../enum/Role';
import auditLogService from './auditLogService';
import { Session } from './sessionService';
import { PaginationParams } from '../utils/pagination';
import {
    VISIBLE_RANDOM_LENGTH,
    hashApiToken,
    isWellFormedApiToken,
    scopeFromCredential,
    tokenPrefixFor,
} from '../utils/apiTokenFormat';

// Tokens ativos por admin: o bastante para um por maquina, sem virar estoque de
// credencial esquecida.
export const MAX_ACTIVE_API_TOKENS = 10;

// ultimoUsoEm e informativo ("usado ha 5 minutos"): gravar a cada requisicao
// seria um UPDATE por consulta do MCP. Uma vez por minuto basta.
export const LAST_USED_GRANULARITY_MS = 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

const CREATE_FIELDS = ['userId', 'name', 'prefix', 'tokenHash', 'scope', 'expiresAt'] as const;

// O que um ADMIN pode criar; escrita geral (OPERATIONS_WRITE) ainda nao tem regra.
export const CREATABLE_SCOPES = [ApiTokenScope.READ_ONLY, ApiTokenScope.POS_SYNC] as const;
export type CreatableScope = (typeof CREATABLE_SCOPES)[number];

export interface ApiTokenInput {
    name: string;
    expiresInDays?: number | null;
    scope?: CreatableScope;
}

export interface ApiTokenView {
    id: number;
    name: string;
    prefix: string;
    scope: ApiTokenScope;
    expiresAt: Date | null;
    lastUsedAt: Date | null;
    // So no token do PDV; nulo nos outros e no PDV que nunca sincronizou.
    lastSyncAt: Date | null;
    revokedAt: Date | null;
    createdAt: Date;
    // Calculado, nunca gravado: nao revogado e nao expirado.
    active: boolean;
}

export class ApiTokenNotFoundError extends Error {
    constructor() {
        super('Token não encontrado.');
    }
}

export class ApiTokenLimitError extends Error {
    constructor() {
        super(`Você pode ter até ${MAX_ACTIVE_API_TOKENS} tokens ativos. Revogue um para criar outro.`);
    }
}

export class ApiTokenOwnerError extends Error {
    constructor() {
        super('Acesso negado');
    }
}

const isActive = (token: Pick<ApiToken, 'revokedAt' | 'expiresAt'>, now: Date) =>
    !token.revokedAt && (!token.expiresAt || token.expiresAt.getTime() > now.getTime());

// O que sai da API: nunca o hash, nunca o token puro.
function toView(token: ApiToken, now = new Date()): ApiTokenView {
    return {
        id: token.id,
        name: token.name,
        prefix: token.prefix,
        scope: token.scope,
        expiresAt: token.expiresAt,
        lastUsedAt: token.lastUsedAt,
        lastSyncAt: token.lastSyncAt,
        revokedAt: token.revokedAt,
        createdAt: token.createdAt,
        active: isActive(token, now),
    };
}

// Trava o dono: o limite de ativos e uma regra sobre varias linhas dele, e duas
// criacoes juntas furariam o limite. Devolve o dono para conferir papel e status.
function lockOwner(ownerId: number, transaction: Transaction) {
    return Customer.findByPk(ownerId, {
        transaction,
        lock: transaction.LOCK.UPDATE,
        attributes: ['id', 'role', 'status'],
    });
}

class ApiTokenService {

    // Resolve o token do header. Qualquer falha volta null, sem dizer qual: quem
    // chama responde a mesma mensagem, e o token inexistente fica igual ao revogado.
    async authenticate(token: string): Promise<Session | null> {
        // Malformado nem chega ao banco.
        if (!isWellFormedApiToken(token)) {
            return null;
        }

        const now = new Date();
        // Igualdade no indice unico do hash; o token puro nunca e comparado.
        const apiToken = await ApiToken.findOne({
            where: { tokenHash: hashApiToken(token) },
            attributes: ['id', 'userId', 'scope', 'expiresAt', 'lastUsedAt', 'revokedAt'],
        });

        // O escopo gravado tem de ser o do prefixo, que ja decidiu quais rotas o token
        // alcanca. Um escopo sem regra (OPERATIONS_WRITE) nunca bate e fica de fora.
        if (!apiToken || !isActive(apiToken, now) || apiToken.scope !== scopeFromCredential(token)) {
            return null;
        }

        // O dono e conferido a cada requisicao, como no JWT: desativar, rebaixar
        // ou dar senha temporaria corta o token na hora.
        const owner = await Customer.findByPk(apiToken.userId, {
            attributes: ['id', 'role', 'status', 'temporaryPassword'],
        });

        if (
            !owner ||
            owner.status !== CustomerStatus.ACTIVE ||
            owner.role !== Role.ADMIN ||
            owner.temporaryPassword
        ) {
            return null;
        }

        await this.touch(apiToken, now);

        return {
            id: owner.id,
            role: owner.role,
            temporaryPassword: false,
            tokenScope: apiToken.scope,
            apiTokenId: apiToken.id,
        };
    }

    // Grava ultimoUsoEm no maximo uma vez por minuto. A condicao vai no WHERE: duas
    // requisicoes juntas nao gravam duas vezes, e o updatedAt (que e da
    // configuracao do token) nao muda com o uso.
    private async touch(apiToken: ApiToken, now: Date) {
        const threshold = new Date(now.getTime() - LAST_USED_GRANULARITY_MS);
        if (apiToken.lastUsedAt && apiToken.lastUsedAt > threshold) {
            return;
        }

        await ApiToken.update(
            { lastUsedAt: now },
            {
                where: {
                    id: apiToken.id,
                    [Op.or]: [{ lastUsedAt: null }, { lastUsedAt: { [Op.lt]: threshold } }],
                },
                silent: true,
            },
        );
    }

    // O PDV terminou uma troca com a API. A condicao no WHERE so deixa a hora avancar:
    // duas requisicoes juntas nao fazem a mais velha sobrescrever a mais nova.
    async recordPosSync(apiTokenId: number, now = new Date()) {
        await ApiToken.update(
            { lastSyncAt: now },
            {
                where: {
                    id: apiTokenId,
                    [Op.or]: [{ lastSyncAt: null }, { lastSyncAt: { [Op.lt]: now } }],
                },
                silent: true,
            },
        );
    }

    // A mais recente entre os tokens do PDV, revogados inclusive: e a ultima vez que
    // chegou dado do balcao, nao importa por qual credencial.
    async lastPosSync(): Promise<Date | null> {
        const latest = await ApiToken.max<Date | null, ApiToken>('lastSyncAt', {
            where: { scope: ApiTokenScope.POS_SYNC },
        });
        return latest ? new Date(latest) : null;
    }

    async list(ownerId: number, { limit, offset }: PaginationParams) {
        const { rows, count } = await ApiToken.findAndCountAll({
            where: { userId: ownerId },
            order: [['createdAt', 'DESC'], ['id', 'DESC']],
            limit,
            offset,
        });
        const now = new Date();

        return { rows: rows.map((token) => toView(token, now)), count };
    }

    // Devolve o token puro junto da visao publica. E a unica vez que ele existe
    // fora da memoria de quem pediu.
    async create(ownerId: number, input: ApiTokenInput): Promise<ApiTokenView & { token: string }> {
        const scope = input.scope ?? ApiTokenScope.READ_ONLY;
        const prefix = tokenPrefixFor(scope);
        const token = prefix + randomBytes(32).toString('base64url');
        const now = new Date();
        const expiresAt = input.expiresInDays ? new Date(now.getTime() + input.expiresInDays * DAY_MS) : null;

        const created = await sequelize.transaction(async (transaction) => {
            const owner = await lockOwner(ownerId, transaction);
            if (!owner || owner.role !== Role.ADMIN || owner.status !== CustomerStatus.ACTIVE) {
                throw new ApiTokenOwnerError();
            }

            const active = await ApiToken.count({
                where: {
                    userId: ownerId,
                    revokedAt: null,
                    [Op.or]: [{ expiresAt: null }, { expiresAt: { [Op.gt]: now } }],
                },
                transaction,
            });
            if (active >= MAX_ACTIVE_API_TOKENS) {
                throw new ApiTokenLimitError();
            }

            // So os campos conhecidos; o dono vem da sessao, e o escopo, da lista fechada.
            const apiToken = await ApiToken.create(
                {
                    name: input.name,
                    expiresAt,
                    prefix: token.slice(0, prefix.length + VISIBLE_RANDOM_LENGTH),
                    tokenHash: hashApiToken(token),
                    scope,
                    userId: ownerId,
                },
                { transaction, fields: [...CREATE_FIELDS] },
            );

            // Nem o token nem o hash entram no log.
            await auditLogService.record(
                {
                    action: AuditAction.API_TOKEN_CREATED,
                    userId: ownerId,
                    createdBy: ownerId,
                    details: {
                        tokenId: apiToken.id,
                        name: apiToken.name,
                        scope: apiToken.scope,
                        expiresAt: expiresAt?.toISOString() ?? null,
                    },
                },
                transaction,
            );

            return apiToken;
        });

        return { ...toView(created, now), token };
    }

    // Token de outro admin responde igual a inexistente. Revogar de novo nao muda
    // nada nem grava outro log.
    async revoke(ownerId: number, tokenId: number) {
        await sequelize.transaction(async (transaction) => {
            const apiToken = await ApiToken.findOne({
                where: { id: tokenId, userId: ownerId },
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            if (!apiToken) {
                throw new ApiTokenNotFoundError();
            }
            if (apiToken.revokedAt) {
                return;
            }

            await apiToken.update({ revokedAt: new Date() }, { transaction, fields: ['revokedAt'] });
            await auditLogService.record(
                {
                    action: AuditAction.API_TOKEN_REVOKED,
                    userId: ownerId,
                    createdBy: ownerId,
                    details: { tokenId: apiToken.id, name: apiToken.name },
                },
                transaction,
            );
        });
    }
}

export default new ApiTokenService();
