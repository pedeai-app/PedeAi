import { Op, Transaction, UniqueConstraintError, WhereOptions } from "sequelize";
import { sequelize } from "../config/database";
import { Customer } from "../models/Customer";
import { Product } from "../models/Product";
import { Purchase } from "../models/Purchase";
import { PurchaseItem } from "../models/PurchaseItem";
import { Origin } from "../enum/Origin";
import { StockMovementType } from "../enum/StockMovementType";
import { PaginationParams } from "../utils/pagination";
import { roundToTwoDecimals } from "../utils/roundDecimal";
import { MAX_STOCK } from "../utils/stockLimits";
import { todayInStore } from "../utils/storeTime";
import { RegistrationError } from "./registrationError";
import stockMovementService from "./stockMovementService";

export interface PurchaseItemInput {
    productId: number;
    quantity: number;
    unitCost: number;
}

export interface PurchaseInput {
    supplier?: string | null;
    invoiceNumber?: string | null;
    note?: string | null;
    // YYYY-MM-DD; sem ela, hoje no fuso da loja.
    purchasedAt?: string;
    items: PurchaseItemInput[];
}

export interface PurchaseFilters {
    productId?: number;
    // YYYY-MM-DD, inclusive: o dia da compra (dataCompra).
    from?: string;
    to?: string;
}

const NOT_FOUND = "Compra não encontrada.";

/**
 * Custo medio ponderado (ADR-0002 §2.5). Com estoque zerado (ou negativo, legado)
 * ou sem custo anterior, vale o custo da compra: a media com um saldo que nao
 * existe distorceria o numero.
 */
export function weightedAverageCost(
    stockBefore: number,
    averageBefore: number | null,
    quantity: number,
    unitCost: number,
): number {
    if (stockBefore <= 0 || averageBefore === null) {
        return roundToTwoDecimals(unitCost);
    }
    return roundToTwoDecimals((stockBefore * averageBefore + quantity * unitCost) / (stockBefore + quantity));
}

class PurchaseService {

    /**
     * Lanca a compra: numa transacao, para cada item trava o produto, soma o
     * estoque (com a movimentacao PURCHASE) e recalcula o custo medio. O id pode
     * vir da origem; se ja estiver gravado, devolve a compra existente sem lancar de novo.
     */
    async create(input: PurchaseInput, id: string | undefined, actorId: number) {
        try {
            return await sequelize.transaction(async (transaction) => {
                if (id !== undefined) {
                    const existing = await this.findWithItems(id, transaction);
                    if (existing) {
                        return { purchase: existing, created: false };
                    }
                }

                const totalAmount = roundToTwoDecimals(
                    input.items.reduce((sum, item) => sum + item.quantity * item.unitCost, 0),
                );

                const purchase = await Purchase.create(
                    {
                        ...(id !== undefined ? { id } : {}),
                        supplier: input.supplier ?? null,
                        invoiceNumber: input.invoiceNumber ?? null,
                        note: input.note ?? null,
                        purchasedAt: input.purchasedAt ?? todayInStore(),
                        totalAmount,
                        createdBy: actorId,
                        origin: Origin.API,
                    },
                    {
                        fields: ["id", "supplier", "invoiceNumber", "note", "purchasedAt", "totalAmount", "createdBy", "origin"],
                        transaction,
                    },
                );

                // Em ordem de produto, como todo lugar que trava varios (ver checkout).
                const items = [...input.items].sort((a, b) => a.productId - b.productId);
                for (const item of items) {
                    await this.receiveItem(purchase, item, actorId, transaction);
                }

                return { purchase: (await this.findWithItems(purchase.id, transaction))!, created: true };
            });
        } catch (error) {
            // Duas requisicoes com o mesmo id ao mesmo tempo: a segunda bate na PK.
            if (error instanceof UniqueConstraintError && id !== undefined) {
                const existing = await this.findWithItems(id);
                if (existing) {
                    return { purchase: existing, created: false };
                }
            }
            throw error;
        }
    }

    private async receiveItem(purchase: Purchase, item: PurchaseItemInput, actorId: number, transaction: Transaction) {
        const product = await Product.scope("withCost").findByPk(item.productId, {
            transaction,
            lock: Transaction.LOCK.UPDATE,
        });
        if (!product) {
            throw new RegistrationError("NOT_FOUND", `Produto ${item.productId} não encontrado.`);
        }
        if (product.stock + item.quantity > MAX_STOCK) {
            throw new RegistrationError(
                "CONFLICT",
                `O estoque de "${product.name}" passaria de ${MAX_STOCK}: tem ${product.stock}.`,
            );
        }

        const previousAverageCost = product.averageCost == null ? null : Number(product.averageCost);
        const newAverageCost = weightedAverageCost(product.stock, previousAverageCost, item.quantity, item.unitCost);

        await PurchaseItem.create(
            {
                purchaseId: purchase.id,
                productId: product.id,
                quantity: item.quantity,
                unitCost: item.unitCost,
                previousAverageCost,
                newAverageCost,
            },
            {
                fields: ["id", "purchaseId", "productId", "quantity", "unitCost", "previousAverageCost", "newAverageCost"],
                transaction,
            },
        );

        // A media usa o estoque de antes da entrada: o apply muda o saldo em seguida.
        product.averageCost = newAverageCost.toFixed(2);
        await product.save({ fields: ["averageCost"], transaction });

        await stockMovementService.apply(
            product,
            { type: StockMovementType.PURCHASE, quantity: item.quantity, purchaseId: purchase.id, createdBy: actorId },
            transaction,
        );
    }

    async getById(id: string) {
        const purchase = await this.findWithItems(id);
        if (!purchase) {
            throw new RegistrationError("NOT_FOUND", NOT_FOUND);
        }
        return purchase;
    }

    // Do dia de compra mais novo para o mais antigo; o lancamento desempata.
    async list({ limit, offset }: PaginationParams, filters: PurchaseFilters) {
        const where: WhereOptions[] = [];

        if (filters.from !== undefined) {
            where.push({ purchasedAt: { [Op.gte]: filters.from } });
        }
        if (filters.to !== undefined) {
            where.push({ purchasedAt: { [Op.lte]: filters.to } });
        }
        if (filters.productId !== undefined) {
            where.push({
                id: {
                    [Op.in]: sequelize.literal(
                        `(SELECT "compraId" FROM itens_compra WHERE "produtoId" = ${sequelize.escape(filters.productId)})`,
                    ),
                },
            });
        }

        return Purchase.findAndCountAll({
            where: { [Op.and]: where },
            include: [{ model: Customer, as: "author", attributes: ["id", "name"] }],
            limit,
            offset,
            order: [["purchasedAt", "DESC"], ["createdAt", "DESC"], ["id", "DESC"]],
            distinct: true,
        });
    }

    private findWithItems(id: string, transaction?: Transaction) {
        return Purchase.findByPk(id, {
            include: [
                {
                    model: PurchaseItem,
                    as: "items",
                    include: [{ model: Product, attributes: ["id", "name"] }],
                },
                { model: Customer, as: "author", attributes: ["id", "name"] },
            ],
            order: [[{ model: PurchaseItem, as: "items" }, "productId", "ASC"]],
            transaction,
        });
    }
}

export default new PurchaseService();
