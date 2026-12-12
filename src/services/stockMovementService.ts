import { Op, Transaction, WhereOptions } from "sequelize";
import { sequelize } from "../config/database";
import { Customer } from "../models/Customer";
import { Product } from "../models/Product";
import { StockMovement } from "../models/StockMovement";
import { Origin } from "../enum/Origin";
import { StockMovementType } from "../enum/StockMovementType";
import { PaginationParams } from "../utils/pagination";
import { STORE_TIME_ZONE } from "../utils/storeTime";
import { MAX_INTEGER, MAX_STOCK } from "../utils/stockLimits";

export class StockMovementError extends Error {
    constructor(public readonly code: "NOT_FOUND" | "CONFLICT", message: string) {
        super(message);
    }
}

export interface MovementInput {
    type: StockMovementType;
    // Com sinal; nunca zero.
    quantity: number;
    orderId?: number | null;
    purchaseId?: string | null;
    reason?: string | null;
    createdBy?: number | null;
}

export interface AdjustmentInput {
    productId: number;
    quantity: number;
    reason: string;
}

export interface StockMovementFilters {
    productId?: number;
    type?: StockMovementType;
    // YYYY-MM-DD, inclusive, no fuso da loja.
    from?: string;
    to?: string;
}

const MOVEMENT_FIELDS = ["id", "productId", "type", "quantity", "balanceAfter", "orderId", "purchaseId", "reason", "createdBy", "origin"] as const;

// Inicio do dia no relogio da loja, calculado pelo Postgres (como no log de auditoria).
const startOfStoreDay = (dateExpression: string) =>
    sequelize.literal(`(CAST(${dateExpression} AS date)::timestamp AT TIME ZONE ${sequelize.escape(STORE_TIME_ZONE)})`);

class StockMovementService {

    /**
     * Unica porta de mudanca do estoque: grava o saldo novo em produtos.estoque e a
     * movimentacao, na transacao de quem chama. O produto tem de vir travado
     * (`lock: Transaction.LOCK.UPDATE`) nessa mesma transacao, senao duas mudancas
     * ao mesmo tempo calculariam o saldo a partir do mesmo valor velho.
     */
    async apply(product: Product, input: MovementInput, transaction: Transaction): Promise<StockMovement> {
        if (!Number.isInteger(input.quantity) || input.quantity === 0) {
            throw new Error("A quantidade da movimentação deve ser um inteiro diferente de zero.");
        }
        const balanceAfter = product.stock + input.quantity;
        if (balanceAfter < 0) {
            throw new StockMovementError(
                "CONFLICT",
                input.quantity < 0
                    ? `O estoque de "${product.name}" ficaria negativo: tem ${product.stock}, a saída é de ${-input.quantity}.`
                    // Saldo legado negativo: nem a entrada o deixa em zero.
                    : `O estoque de "${product.name}" está negativo (${product.stock}) e continuaria negativo com a entrada de ${input.quantity}; ajuste o estoque antes.`,
            );
        }
        // Barreira da coluna: sem ela o Postgres recusaria com erro 500.
        if (balanceAfter > MAX_INTEGER) {
            throw new StockMovementError("CONFLICT", `O estoque de "${product.name}" passaria do limite da coluna.`);
        }

        product.stock = balanceAfter;
        await product.save({ fields: ["stock"], transaction });

        return StockMovement.create(
            {
                productId: product.id,
                type: input.type,
                quantity: input.quantity,
                balanceAfter,
                orderId: input.orderId ?? null,
                purchaseId: input.purchaseId ?? null,
                reason: input.reason ?? null,
                createdBy: input.createdBy ?? null,
                origin: Origin.API,
            },
            { fields: [...MOVEMENT_FIELDS], transaction },
        );
    }

    // Correcao feita a mao (contagem, perda, quebra): um registro compensatorio novo.
    async adjust(input: AdjustmentInput, actorId: number): Promise<StockMovement> {
        return sequelize.transaction(async (transaction) => {
            const product = await Product.findByPk(input.productId, { transaction, lock: Transaction.LOCK.UPDATE });
            if (!product) {
                throw new StockMovementError("NOT_FOUND", "Produto não encontrado.");
            }
            // O mesmo teto do cadastro: acima dele o formulario do produto nao salvaria mais.
            // So para entrada: a saida de um estoque ja acima do teto (vindo do PDV) e a correcao.
            if (input.quantity > 0 && product.stock + input.quantity > MAX_STOCK) {
                throw new StockMovementError(
                    "CONFLICT",
                    `O estoque de "${product.name}" passaria de ${MAX_STOCK}: tem ${product.stock}.`,
                );
            }
            return this.apply(
                product,
                { type: StockMovementType.MANUAL_ADJUSTMENT, quantity: input.quantity, reason: input.reason, createdBy: actorId },
                transaction,
            );
        });
    }

    // Do mais novo para o mais antigo; o id (UUID) so desempata o mesmo instante.
    async list({ limit, offset }: PaginationParams, filters: StockMovementFilters) {
        const where: WhereOptions[] = [];

        if (filters.productId !== undefined) {
            where.push({ productId: filters.productId });
        }
        if (filters.type !== undefined) {
            where.push({ type: filters.type });
        }
        if (filters.from !== undefined) {
            where.push({ createdAt: { [Op.gte]: startOfStoreDay(sequelize.escape(filters.from)) } });
        }
        if (filters.to !== undefined) {
            where.push({ createdAt: { [Op.lt]: startOfStoreDay(`${sequelize.escape(filters.to)}::date + 1`) } });
        }

        return StockMovement.findAndCountAll({
            where: { [Op.and]: where },
            include: [
                { model: Product, attributes: ["id", "name"] },
                { model: Customer, as: "author", attributes: ["id", "name"] },
            ],
            limit,
            offset,
            order: [["createdAt", "DESC"], ["id", "DESC"]],
            distinct: true,
        });
    }
}

export default new StockMovementService();
