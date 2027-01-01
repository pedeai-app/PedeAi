import { Transaction, UniqueConstraintError } from "sequelize";
import { sequelize } from "../../config/database";
import { Category } from "../../models/Category";
import { Customer } from "../../models/Customer";
import { Product } from "../../models/Product";
import { AuditAction } from "../../enum/AuditAction";
import { CustomerStatus } from "../../enum/CustomerStatus";
import { Origin } from "../../enum/Origin";
import { Permission } from "../../enum/Permission";
import { StockMovementType } from "../../enum/StockMovementType";
import { AccessError } from "../accessError";
import auditLogService from "../auditLogService";
import permissionService from "../permissionService";
import { RegistrationError } from "../registrationError";
import stockMovementService from "../stockMovementService";
import { toCatalogProduct } from "./posCatalogService";

export interface PosProductInput {
    code: string;
    name: string;
    price: number;
    // Nulo: quem cadastrou nao sabe quanto pagou.
    cost: number | null;
    stock: number;
    categoryId: number | null;
}

class PosProductService {

    async listCategories() {
        return Category.findAll({ where: { active: true }, attributes: ["id", "name"], order: [["name", "ASC"]] });
    }

    /**
     * Produto novo lido no balcao. Devolve no formato do catalogo, para o PDV vender na
     * hora. O custo informado e o custo inicial, como na importacao: a partir da primeira
     * compra, quem manda e a media ponderada.
     */
    async register(input: PosProductInput, operatorId: number) {
        await this.requireRegistrar(operatorId);
        await this.requireFreeCode(input.code);

        try {
            return await sequelize.transaction(async (transaction) => {
                // Travada: excluir ou desativar a categoria espera o cadastro terminar.
                const category = await this.findCategory(input.categoryId, transaction);
                // Nasce com zero: o estoque informado entra como saldo inicial no extrato.
                const created = await Product.create(
                    {
                        name: input.name,
                        price: input.price.toFixed(2),
                        averageCost: input.cost === null ? null : input.cost.toFixed(2),
                        categoryId: category?.id ?? null,
                        pdvCode: input.code,
                        stock: 0,
                        active: true,
                    },
                    { fields: ["name", "price", "averageCost", "categoryId", "pdvCode", "stock", "active"], transaction },
                );
                if (input.stock > 0) {
                    await stockMovementService.apply(
                        created,
                        {
                            type: StockMovementType.INITIAL_BALANCE,
                            quantity: input.stock,
                            createdBy: operatorId,
                            origin: Origin.PDV,
                        },
                        transaction,
                    );
                }
                await auditLogService.record({
                    action: AuditAction.PRODUCT_CREATED,
                    createdBy: operatorId,
                    origin: Origin.PDV,
                    details: {
                        productId: created.id,
                        after: {
                            name: input.name,
                            price: input.price.toFixed(2),
                            averageCost: input.cost === null ? null : input.cost.toFixed(2),
                        },
                    },
                }, transaction);
                return toCatalogProduct(created, category?.name ?? null);
            });
        } catch (error) {
            // Dois cadastros do mesmo codigo ao mesmo tempo: o segundo bate no indice unico.
            if (error instanceof UniqueConstraintError) {
                await this.requireFreeCode(input.code);
            }
            throw error;
        }
    }

    // Como nos pedidos: quem age e o operador do PIN, conferido no banco.
    private async requireRegistrar(operatorId: number) {
        const operator = await Customer.findByPk(operatorId, { attributes: ["id", "role", "status"] });
        if (
            !operator
            || operator.status !== CustomerStatus.ACTIVE
            || !(await permissionService.hasPermission(operator, Permission.MANAGE_REGISTRATIONS))
        ) {
            throw new AccessError("FORBIDDEN", "Este operador não pode cadastrar produtos.");
        }
    }

    private async findCategory(id: number | null, transaction: Transaction) {
        if (id === null) {
            return null;
        }
        const category = await Category.findOne({ where: { id, active: true }, transaction, lock: transaction.LOCK.SHARE });
        if (!category) {
            throw new RegistrationError("NOT_FOUND", "Categoria não encontrada ou desativada.");
        }
        return category;
    }

    private async requireFreeCode(code: string) {
        const existing = await Product.findOne({ where: { pdvCode: code }, attributes: ["name", "active"] });
        if (existing) {
            throw new RegistrationError(
                "CONFLICT",
                existing.active
                    ? `Este código já é do produto "${existing.name}".`
                    : `Este código é do produto "${existing.name}", que está desativado. Ative-o no painel do site.`,
            );
        }
    }
}

export default new PosProductService();
