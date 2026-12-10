import { sequelize } from "../config/database";
import { StoreShift } from "../models/StoreShift";
import { AuditAction } from "../enum/AuditAction";
import auditLogService from "./auditLogService";
import { describeOpening, findOverlap, Shift, statusAt, StoreHoursStatus } from "./storeHours/schedule";
import { STORE_TIME_ZONE } from "../utils/storeTime";
import { RegistrationError } from "./registrationError";

const SHIFT_FIELDS = ["weekday", "opensAt", "closesAt"] as const;

export interface StoreHours extends StoreHoursStatus {
    timeZone: string;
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
        return { timeZone: STORE_TIME_ZONE, ...statusAt(shifts, now), shifts };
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
    // conferiu formato e sobreposicao; a sobreposicao e conferida de novo aqui,
    // porque turno cruzado grava uma semana que a conta do horario nao entende.
    async saveShifts(shifts: Shift[], userId: number, now = new Date()): Promise<StoreHours> {
        if (findOverlap(shifts)) {
            throw new RegistrationError("CONFLICT", "Há turnos que se sobrepõem.");
        }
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

            return { timeZone: STORE_TIME_ZONE, ...statusAt(after, now), shifts: after };
        });
    }
}

export default new StoreHoursService();
