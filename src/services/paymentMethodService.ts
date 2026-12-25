import { Op, Transaction, UniqueConstraintError, WhereOptions } from "sequelize";
import { sequelize } from "../config/database";
import { PaymentMethod } from "../models/PaymentMethod";
import { AuditAction } from "../enum/AuditAction";
import { PaymentAvailability, PaymentBaseType } from "../enum/PaymentMethod";
import { Origin } from "../enum/Origin";
import { roundToTwoDecimals } from "../utils/roundDecimal";
import auditLogService from "./auditLogService";
import { RegistrationError } from "./registrationError";

// O que o corpo da requisicao pode escrever. id, criadoPor e origem nao entram:
// o id so e aceito no create, e os outros dois vem de quem chama.
const ALLOWED_FIELDS = [
    "name", "baseType", "feePercentage", "settlementTerm", "settlementTermUnit", "availableIn", "active",
] as const;

export type PaymentMethodData = Pick<PaymentMethod, (typeof ALLOWED_FIELDS)[number]>;
export type PaymentMethodInput = Partial<PaymentMethodData>;

export interface PaymentMethodFilters {
    active?: boolean;
}

const NOT_FOUND = "Forma de pagamento não encontrada.";

// Formas que o site pode oferecer: ativas e disponiveis fora do balcao.
const ONLINE_WHERE = {
    active: true,
    availableIn: { [Op.in]: [PaymentAvailability.ONLINE, PaymentAvailability.BOTH] },
};

export interface CheckoutPayment {
    method: PaymentMethod | null;
    changeFor: number | null;
}

// Copia so os campos conhecidos que vieram, para os ausentes ficarem no padrao
// (create) ou como estao (update). A taxa entra ja arredondada em centesimos.
function pickFields(input: PaymentMethodInput): PaymentMethodInput {
    const values: Record<string, unknown> = {};
    for (const field of ALLOWED_FIELDS) {
        if (input[field] !== undefined) {
            values[field] = input[field];
        }
    }
    if (input.feePercentage !== undefined) {
        values.feePercentage = roundToTwoDecimals(input.feePercentage);
    }
    return values as PaymentMethodInput;
}

function toData(paymentMethod: PaymentMethod): PaymentMethodData {
    return Object.fromEntries(
        ALLOWED_FIELDS.map((field) => [field, paymentMethod[field]]),
    ) as PaymentMethodData;
}

class PaymentMethodService {

    // Lista publica do carrinho: so o que o cliente precisa ver. Taxa e prazo de
    // recebimento sao da gestao.
    async listOnline() {
        return PaymentMethod.findAll({
            where: ONLINE_WHERE,
            attributes: ["id", "name", "baseType"],
            order: [["name", "ASC"], ["createdAt", "ASC"]],
        });
    }

    // Confere a forma escolhida no checkout. Obrigatoria quando a loja tem alguma
    // forma para o site; sem nenhuma cadastrada, o pedido segue sem (loja ainda
    // configurando). O troco contra o total e conferido no checkout, que tem o total.
    // Chamado duas vezes no checkout: antes do mapa (recusa sem gastar cota) e dentro
    // da transacao (vale o estado da forma no momento em que o pedido e gravado).
    async resolveForCheckout(
        paymentMethodId: string | null,
        changeFor: number | null,
        transaction?: Transaction,
    ): Promise<CheckoutPayment> {
        if (!paymentMethodId) {
            if (await PaymentMethod.count({ where: ONLINE_WHERE, transaction }) > 0) {
                throw new Error("Escolha a forma de pagamento.");
            }
            if (changeFor !== null) {
                throw new Error("Troco só vale para pagamento em dinheiro.");
            }
            return { method: null, changeFor: null };
        }

        const method = await PaymentMethod.findOne({ where: { ...ONLINE_WHERE, id: paymentMethodId }, transaction });
        if (!method) {
            throw new Error("Forma de pagamento indisponível para pedido pelo site.");
        }
        if (changeFor !== null && method.baseType !== PaymentBaseType.CASH) {
            throw new Error("Troco só vale para pagamento em dinheiro.");
        }
        return { method, changeFor: changeFor === null ? null : roundToTwoDecimals(changeFor) };
    }

    async list(filters: PaymentMethodFilters = {}) {
        const where: WhereOptions = {};
        if (filters.active !== undefined) {
            Object.assign(where, { active: filters.active });
        }
        return PaymentMethod.findAll({ where, order: [["name", "ASC"], ["createdAt", "ASC"]] });
    }

    async getById(id: string) {
        const paymentMethod = await PaymentMethod.findByPk(id);
        if (!paymentMethod) {
            throw new RegistrationError("NOT_FOUND", NOT_FOUND);
        }
        return paymentMethod;
    }

    // O id pode vir de quem criou (o PDV gera o seu). Receber de novo um id ja
    // gravado devolve o que existe, sem duplicar nem alterar: o reenvio de uma
    // sincronizacao interrompida nao pode virar edicao.
    async create(input: PaymentMethodInput, id: string | undefined, userId: number) {
        try {
            return await sequelize.transaction(async (transaction) => {
                if (id !== undefined) {
                    const existing = await PaymentMethod.findByPk(id, { transaction });
                    if (existing) {
                        return { paymentMethod: existing, created: false };
                    }
                }

                const values: Record<string, unknown> = { ...pickFields(input), createdBy: userId, origin: Origin.API };
                if (id !== undefined) {
                    values.id = id;
                }

                const paymentMethod = await PaymentMethod.create(values, {
                    transaction,
                    fields: ["id", ...ALLOWED_FIELDS, "createdBy", "origin"],
                });

                await auditLogService.record({
                    action: AuditAction.PAYMENT_METHOD_CREATED,
                    createdBy: userId,
                    details: { paymentMethodId: paymentMethod.id, before: null, after: toData(paymentMethod) },
                }, transaction);

                return { paymentMethod, created: true };
            });
        } catch (error) {
            // Duas requisicoes com o mesmo id ao mesmo tempo: a segunda perde no
            // INSERT e devolve o que a primeira gravou.
            if (error instanceof UniqueConstraintError && id !== undefined) {
                const existing = await PaymentMethod.findByPk(id);
                if (existing) {
                    return { paymentMethod: existing, created: false };
                }
            }
            throw error;
        }
    }

    // Atualizacao parcial. O log guarda o antes e o depois; sem mudanca, nada e
    // gravado.
    async update(id: string, input: PaymentMethodInput, userId: number) {
        return sequelize.transaction(async (transaction) => {
            const paymentMethod = await PaymentMethod.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
            if (!paymentMethod) {
                throw new RegistrationError("NOT_FOUND", NOT_FOUND);
            }

            const before = toData(paymentMethod);
            const after = { ...before, ...pickFields(input) };
            if (JSON.stringify(before) === JSON.stringify(after)) {
                return paymentMethod;
            }

            await paymentMethod.update(after, { transaction, fields: [...ALLOWED_FIELDS] });

            await auditLogService.record({
                action: AuditAction.PAYMENT_METHOD_UPDATED,
                createdBy: userId,
                details: { paymentMethodId: paymentMethod.id, before, after: toData(paymentMethod) },
            }, transaction);

            return paymentMethod;
        });
    }

    // Nao apaga: vendas vao apontar para a forma usada. Inativa sai das telas de
    // venda e volta com um PUT active=true. Desativar o que ja esta inativo nao
    // muda nada e nao vai para o log.
    async deactivate(id: string, userId: number) {
        return sequelize.transaction(async (transaction) => {
            const paymentMethod = await PaymentMethod.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
            if (!paymentMethod) {
                throw new RegistrationError("NOT_FOUND", NOT_FOUND);
            }
            if (!paymentMethod.active) {
                return paymentMethod;
            }

            const before = toData(paymentMethod);
            await paymentMethod.update({ active: false }, { transaction, fields: ["active"] });

            await auditLogService.record({
                action: AuditAction.PAYMENT_METHOD_DEACTIVATED,
                createdBy: userId,
                details: { paymentMethodId: paymentMethod.id, before, after: toData(paymentMethod) },
            }, transaction);

            return paymentMethod;
        });
    }
}

export default new PaymentMethodService();
