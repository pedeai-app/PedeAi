import { sequelize } from "../config/database";
import { StoreShift } from "../models/StoreShift";
import { AuditAction } from "../enum/AuditAction";
import auditLogService from "./auditLogService";
import { describeOpening, Shift, statusAt, STORE_TIMEZONE, StoreHoursStatus } from "./storeHours/schedule";

const SHIFT_FIELDS = ["weekday", "opensAt", "closesAt"] as const;

export interface StoreHours extends StoreHoursStatus {
    timezone: string;
    shifts: Shift[];
}

// Pedido fora do horario: o controller responde 409 com a proxima abertura.
export class StoreClosedError extends Error {
    constructor(message: string, readonly nextOpeningAt: Date) {
        super(message);
    }
}

function toShift(row: StoreShift): Shift {
    return { weekday: row.weekday, opensAt: row.opensAt, closesAt: row.closesAt };
}

class StoreHoursService {

    async listShifts(): Promise<Shift[]> {
        const rows = await StoreShift.findAll({ order: [["weekday", "ASC"], ["opensAt", "ASC"]] });
        return rows.map(toShift);
    }

    async getHours(now = new Date()): Promise<StoreHours> {
        const shifts = await this.listShifts();
        return { timezone: STORE_TIMEZONE, ...statusAt(shifts, now), shifts };
    }

    // Recusa o pedido fora do horario. Loja sem horario cadastrado aceita sempre.
    async ensureOpen(now = new Date()): Promise<void> {
        const status = statusAt(await this.listShifts(), now);
        if (!status.open) {
            const opening = status.nextOpeningAt!;
            throw new StoreClosedError(`A loja está fechada agora. Abre ${describeOpening(now, opening)}.`, opening);
        }
    }

    // Substitui a semana inteira; o log guarda o antes e o depois. O validator ja
    // conferiu formato e sobreposicao.
    async saveShifts(shifts: Shift[], userId: number, now = new Date()): Promise<StoreHours> {
        return sequelize.transaction(async (transaction) => {
            // Dois saves ao mesmo tempo nao podem misturar as semanas.
            await sequelize.query("LOCK TABLE horarios_funcionamento IN EXCLUSIVE MODE", { transaction });

            const before = (await StoreShift.findAll({ transaction, order: [["weekday", "ASC"], ["opensAt", "ASC"]] })).map(toShift);
            await StoreShift.destroy({ where: {}, transaction });
            await StoreShift.bulkCreate(
                shifts.map((shift) => Object.fromEntries(SHIFT_FIELDS.map((field) => [field, shift[field]]))),
                { transaction, fields: [...SHIFT_FIELDS] },
            );
            const after = (await StoreShift.findAll({ transaction, order: [["weekday", "ASC"], ["opensAt", "ASC"]] })).map(toShift);

            await auditLogService.record({
                action: AuditAction.STORE_HOURS_CHANGED,
                createdBy: userId,
                details: { before, after },
            }, transaction);

            return { timezone: STORE_TIMEZONE, ...statusAt(after, now), shifts: after };
        });
    }
}

export default new StoreHoursService();
