import { Op, Transaction, WhereOptions } from "sequelize";
import { sequelize } from "../config/database";
import { AuditLog } from "../models/AuditLog";
import { Customer } from "../models/Customer";
import { AuditAction, AuditOrigin } from "../enum/AuditAction";
import { PaginationParams } from "../utils/pagination";
import { STORE_TIME_ZONE } from "../utils/storeTime";

export interface AuditEntry {
    action: AuditAction;
    // A quem o registro se refere; nulo se ninguem foi identificado.
    userId?: number | null;
    // Quem estava logado; nulo antes do login.
    createdBy?: number | null;
    details?: Record<string, unknown> | null;
    // De onde partiu a acao; sem ela, a propria API.
    origin?: AuditOrigin;
}

export interface AuditLogFilters {
    action?: string;
    userId?: number;
    // YYYY-MM-DD, inclusive, no fuso da loja.
    from?: string;
    to?: string;
}

// Inicio do dia no relogio da loja, calculado pelo proprio Postgres (que conhece
// o horario de verao de cada ano).
const startOfStoreDay = (dateExpression: string) =>
    sequelize.literal(`(CAST(${dateExpression} AS date)::timestamp AT TIME ZONE ${sequelize.escape(STORE_TIME_ZONE)})`);

class AuditLogService {

    // Do mais novo para o mais antigo. O id e UUID e nao diz ordem: o desempate
    // por ele so deixa a paginacao estavel quando dois registros caem no mesmo instante.
    async list({ limit, offset }: PaginationParams, filters: AuditLogFilters) {
        const where: WhereOptions[] = [];

        if (filters.action !== undefined) {
            where.push({ action: filters.action });
        }
        if (filters.userId !== undefined) {
            where.push({ userId: filters.userId });
        }
        if (filters.from !== undefined) {
            where.push({ createdAt: { [Op.gte]: startOfStoreDay(sequelize.escape(filters.from)) } });
        }
        if (filters.to !== undefined) {
            where.push({ createdAt: { [Op.lt]: startOfStoreDay(`${sequelize.escape(filters.to)}::date + 1`) } });
        }

        return AuditLog.findAndCountAll({
            where: { [Op.and]: where },
            // So id e nome: o log mostra de quem e, nao o cadastro.
            include: [
                { model: Customer, as: "user", attributes: ["id", "name"] },
                { model: Customer, as: "author", attributes: ["id", "name"] },
            ],
            limit,
            offset,
            order: [["createdAt", "DESC"], ["id", "DESC"]],
            distinct: true,
        });
    }

    // So INSERT: log nao se altera nem se apaga. Alteracao de configuracao passa
    // a `transaction` da propria mudanca, para o log e a mudanca entrarem juntos
    // ou nenhum dos dois.
    async record(entry: AuditEntry, transaction?: Transaction) {
        return AuditLog.create(
            {
                action: entry.action,
                userId: entry.userId ?? null,
                createdBy: entry.createdBy ?? null,
                details: entry.details ?? null,
                origin: entry.origin ?? AuditOrigin.API,
            },
            { transaction },
        );
    }
}

export default new AuditLogService();
