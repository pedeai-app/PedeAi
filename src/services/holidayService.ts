import { Op, Transaction, UniqueConstraintError, WhereOptions } from "sequelize";
import { sequelize } from "../config/database";
import { Holiday } from "../models/Holiday";
import { AuditAction } from "../enum/AuditAction";
import { Origin } from "../enum/Origin";
import auditLogService from "./auditLogService";
import { RegistrationError } from "./registrationError";

const ALLOWED_FIELDS = ["date", "description"] as const;

export type HolidayData = Pick<Holiday, (typeof ALLOWED_FIELDS)[number]>;
export type HolidayInput = Partial<HolidayData>;

export interface HolidayFilters {
    year?: number;
}

const NOT_FOUND = "Feriado não encontrado.";
const DATE_TAKEN = "Já existe um feriado nesta data.";

function pickFields(input: HolidayInput): HolidayInput {
    const values: HolidayInput = {};
    for (const field of ALLOWED_FIELDS) {
        if (input[field] !== undefined) {
            values[field] = input[field];
        }
    }
    return values;
}

function toData(holiday: Holiday): HolidayData {
    return { date: holiday.date, description: holiday.description };
}

class HolidayService {

    async list(filters: HolidayFilters = {}) {
        const where: WhereOptions = {};
        if (filters.year !== undefined) {
            Object.assign(where, { date: { [Op.between]: [`${filters.year}-01-01`, `${filters.year}-12-31`] } });
        }
        return Holiday.findAll({ where, order: [["date", "ASC"]] });
    }

    async getById(id: string) {
        const holiday = await Holiday.findByPk(id);
        if (!holiday) {
            throw new RegistrationError("NOT_FOUND", NOT_FOUND);
        }
        return holiday;
    }

    // Mesmo contrato da forma de pagamento: id ja gravado devolve o existente, sem
    // alterar. Data de outro feriado e conflito.
    async create(input: HolidayData, id: string | undefined, userId: number) {
        try {
            return await sequelize.transaction(async (transaction) => {
                if (id !== undefined) {
                    const existing = await Holiday.findByPk(id, { transaction });
                    if (existing) {
                        return { holiday: existing, created: false };
                    }
                }

                await this.ensureDateIsFree(input.date, null, transaction);

                const values: Record<string, unknown> = { ...pickFields(input), createdBy: userId, origin: Origin.API };
                if (id !== undefined) {
                    values.id = id;
                }

                const holiday = await Holiday.create(values, {
                    transaction,
                    fields: ["id", ...ALLOWED_FIELDS, "createdBy", "origin"],
                });

                await auditLogService.record({
                    action: AuditAction.HOLIDAY_CREATED,
                    createdBy: userId,
                    details: { holidayId: holiday.id, before: null, after: toData(holiday) },
                }, transaction);

                return { holiday, created: true };
            });
        } catch (error) {
            if (error instanceof UniqueConstraintError) {
                if (id !== undefined) {
                    const existing = await Holiday.findByPk(id);
                    if (existing) {
                        return { holiday: existing, created: false };
                    }
                }
                // A checagem acima nao ve o feriado que outra requisicao gravou
                // ao mesmo tempo: quem barra e o UNIQUE da data.
                throw new RegistrationError("CONFLICT", DATE_TAKEN);
            }
            throw error;
        }
    }

    async update(id: string, input: HolidayInput, userId: number) {
        try {
            return await sequelize.transaction(async (transaction) => {
                const holiday = await Holiday.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
                if (!holiday) {
                    throw new RegistrationError("NOT_FOUND", NOT_FOUND);
                }

                const before = toData(holiday);
                const after = { ...before, ...pickFields(input) };
                if (JSON.stringify(before) === JSON.stringify(after)) {
                    return holiday;
                }

                if (after.date !== before.date) {
                    await this.ensureDateIsFree(after.date, id, transaction);
                }

                await holiday.update(after, { transaction, fields: [...ALLOWED_FIELDS] });

                await auditLogService.record({
                    action: AuditAction.HOLIDAY_UPDATED,
                    createdBy: userId,
                    details: { holidayId: holiday.id, before, after: toData(holiday) },
                }, transaction);

                return holiday;
            });
        } catch (error) {
            if (error instanceof UniqueConstraintError) {
                throw new RegistrationError("CONFLICT", DATE_TAKEN);
            }
            throw error;
        }
    }

    // Feriado e configuracao e nada aponta para ele: pode sair. O que ele era
    // fica no log.
    async remove(id: string, userId: number) {
        return sequelize.transaction(async (transaction) => {
            const holiday = await Holiday.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
            if (!holiday) {
                throw new RegistrationError("NOT_FOUND", NOT_FOUND);
            }

            const before = toData(holiday);
            await holiday.destroy({ transaction });

            await auditLogService.record({
                action: AuditAction.HOLIDAY_DELETED,
                createdBy: userId,
                details: { holidayId: holiday.id, before, after: null },
            }, transaction);
        });
    }

    private async ensureDateIsFree(date: string, ignoreId: string | null, transaction: Transaction) {
        const where: WhereOptions = ignoreId ? { date, id: { [Op.ne]: ignoreId } } : { date };
        const taken = await Holiday.findOne({ where, attributes: ["id"], transaction });
        if (taken) {
            throw new RegistrationError("CONFLICT", DATE_TAKEN);
        }
    }
}

export default new HolidayService();
