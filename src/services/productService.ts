import { ForeignKeyConstraintError, Op, Transaction, WhereOptions } from 'sequelize';
import { sequelize } from '../config/database';
import { Product } from '../models/Product';
import { Category } from '../models/Category';
import { PaginationParams } from '../utils/pagination';
import { AVAILABLE_FILTER } from './productAvailability';
import { ON_SALE_FILTER } from './productPrice';
import { LOW_MARGIN_FILTER, marginOf } from './productMargin';
import auditLogService from './auditLogService';
import productImageService from './productImageService';
import { OrderItem } from '../models/OrderItem';
import { StockMovement } from '../models/StockMovement';
import { StockMovementType } from '../enum/StockMovementType';
import stockMovementService from './stockMovementService';
import { AuditAction } from '../enum/AuditAction';
import { toCents } from '../utils/money';

// O estoque fica de fora: so muda pelo stockMovementService, com a movimentacao.
const ALLOWED_FIELDS = ["name", "description", "price", "promotionalPrice", "promotionAtCounter", "minStock", "imageUrl", "active", "categoryId"] as const;

// Motivo do ajuste quando o estoque e trocado pelo formulario do produto.
export const PRODUCT_FORM_ADJUSTMENT_REASON = "Alterado no cadastro do produto.";

export class ProductInUseError extends Error {
    constructor() {
        super("Este produto já tem pedidos ou movimentações de estoque e não pode ser excluído. Desative-o para tirá-lo da loja.");
    }
}

interface Prices {
    price: string;
    promotionalPrice: string | null;
    promotionAtCounter: boolean;
}

// DECIMAL vem do pg como string e do corpo como numero ou texto: tudo em "25.90". Sem
// promocao, a escolha do balcao volta a falso: ela e da promocao, nao do produto.
function toPrices(price: number | string, promotionalPrice?: number | string | null, atCounter = false): Prices {
    const format = (value: number | string) => toCents(Number(value)).toFixed(2);
    return {
        price: format(price),
        promotionalPrice: promotionalPrice == null ? null : format(promotionalPrice),
        promotionAtCounter: promotionalPrice != null && atCounter,
    };
}

function assertPromotionLowersPrice({ price, promotionalPrice }: Prices) {
    if (promotionalPrice !== null && Number(promotionalPrice) >= Number(price)) {
        throw new Error("O preço promocional deve ser menor que o preço normal.");
    }
}

export interface ProductFilters {
    q?: string;
    categoryId?: number;
    active?: boolean;
    /** So o que pode ser vendido: produto ativo e categoria ativa (ou nenhuma). */
    available?: boolean;
    /** So produto sem foto: a lista de trabalho de quem fotografa o catalogo. */
    withoutImage?: boolean;
    /** So o que esta em promocao. */
    onSale?: boolean;
    /** So o que da pouco ganho ou prejuizo. Revela o custo: nunca vem da rota publica. */
    lowMargin?: boolean;
}

class ProductService {

    async createProduct(productData: {
        name: string;
        description?: string;
        price: number;
        promotionalPrice?: number | null;
        promotionAtCounter?: boolean;
        stock: number;
        minStock?: number;
        imageUrl?: string;
        active?: boolean;
        categoryId?: number;
    }, actorId: number) {
        const prices = toPrices(productData.price, productData.promotionalPrice, productData.promotionAtCounter);
        assertPromotionLowersPrice(prices);

        // Nasce com zero e recebe o estoque informado como saldo inicial, para o
        // extrato comecar junto com o produto.
        return sequelize.transaction(async (transaction) => {
            const product = await Product.create(
                { ...productData, ...prices, stock: 0 },
                { fields: [...ALLOWED_FIELDS, "stock"], transaction },
            );
            if (productData.stock > 0) {
                await stockMovementService.apply(
                    product,
                    { type: StockMovementType.INITIAL_BALANCE, quantity: productData.stock, createdBy: actorId },
                    transaction,
                );
            }
            return product;
        });
    }

    /** A listagem com custo e ganho, para a gestao. */
    async listProductMargins(pagination: PaginationParams, filters: ProductFilters = {}) {
        const { rows, count } = await this.listProducts(pagination, filters, 'withCost');
        return { rows: rows.map((product) => ({ ...product.toJSON(), ...marginOf(product) })), count };
    }

    async listProducts(
        { limit, offset }: PaginationParams,
        filters: ProductFilters = {},
        scope: 'defaultScope' | 'withCost' = 'defaultScope',
    ) {
        // Condicoes acumuladas num AND, e nao com Object.assign: a busca e a
        // disponibilidade usam as duas um [Op.or], e a segunda sobrescreveria a
        // primeira em silencio — a busca pararia de filtrar sem erro nenhum.
        const conditions: WhereOptions[] = [];

        if (filters.q) {
            conditions.push({
                [Op.or]: [
                    { name: { [Op.iLike]: `%${filters.q}%` } },
                    { description: { [Op.iLike]: `%${filters.q}%` } },
                ],
            });
        }
        if (filters.categoryId !== undefined) {
            conditions.push({ categoryId: filters.categoryId });
        }
        if (filters.active !== undefined) {
            conditions.push({ active: filters.active });
        }
        if (filters.available) {
            conditions.push(AVAILABLE_FILTER);
        }
        if (filters.onSale) {
            conditions.push(ON_SALE_FILTER);
        }
        if (filters.lowMargin) {
            conditions.push(LOW_MARGIN_FILTER);
        }
        if (filters.withoutImage) {
            conditions.push({ [Op.or]: [{ imageUrl: null }, { imageUrl: '' }] });
        }

        return await Product.scope(scope).findAndCountAll({
            where: { [Op.and]: conditions },
            include: [{ model: Category }],
            limit,
            offset,
            order: [["id", "ASC"]],
            distinct: true,
            // O filtro de disponibilidade le a coluna da categoria pelo alias do
            // include. Sem isto o Sequelize poe o limit numa subconsulta onde o
            // alias nao existe. A relacao e 1:1, entao nao ha linha duplicada.
            subQuery: false,
        });
    }
    // Com a categoria: o detalhe precisa dela para dizer ao cliente se o
    // produto pode ser comprado. Inativo continua sendo devolvido — o admin abre
    // pelo mesmo endpoint para editar e reativar.
    async getProductById(id: number) {
        return await Product.findByPk(id, { include: [{ model: Category }] });
    }

    async updateProduct(id: number,
        productData: {
            name: string;
            description?: string;
            price: number;
            promotionalPrice?: number | null;
            promotionAtCounter?: boolean;
            stock: number;
            minStock?: number;
            imageUrl?: string;
            active?: boolean;
            categoryId?: number;
        }, actorId: number) {
        let oldUrls: (string | null | undefined)[] = [];
        let photoChanged = false;

        const updated = await sequelize.transaction(async (transaction) => {
            const product = await Product.findByPk(id, { transaction, lock: Transaction.LOCK.UPDATE });
            if (!product) {
                throw new Error("Produto não encontrado.");
            }

            // O que nao veio no corpo continua como esta gravado.
            const before = toPrices(product.price, product.promotionalPrice, product.promotionAtCounter);
            const after = toPrices(
                productData.price ?? product.price,
                productData.promotionalPrice === undefined ? product.promotionalPrice : productData.promotionalPrice,
                productData.promotionAtCounter ?? product.promotionAtCounter,
            );
            assertPromotionLowersPrice(after);

            // URL da foto trocada a mao: a miniatura era da foto anterior e mostraria a
            // imagem errada nas listas. Sai junto, e os arquivos antigos saem do bucket.
            photoChanged = productData.imageUrl !== undefined && productData.imageUrl !== product.imageUrl;
            oldUrls = [product.imageUrl, product.thumbnailUrl];

            // Estoque diferente no formulario vira ajuste manual, com a diferenca.
            const difference = productData.stock !== undefined ? productData.stock - product.stock : 0;
            if (difference !== 0) {
                await stockMovementService.apply(
                    product,
                    {
                        type: StockMovementType.MANUAL_ADJUSTMENT,
                        quantity: difference,
                        reason: PRODUCT_FORM_ADJUSTMENT_REASON,
                        createdBy: actorId,
                    },
                    transaction,
                );
            }

            if (JSON.stringify(before) !== JSON.stringify(after)) {
                await auditLogService.record({
                    action: AuditAction.PRODUCT_PRICE_CHANGED,
                    createdBy: actorId,
                    details: {
                        productId: product.id,
                        before: { name: product.name, ...before },
                        after: { name: productData.name ?? product.name, ...after },
                    },
                }, transaction);
            }

            return product.update(
                photoChanged ? { ...productData, ...after, thumbnailUrl: null } : { ...productData, ...after },
                { fields: photoChanged ? [...ALLOWED_FIELDS, "thumbnailUrl"] : [...ALLOWED_FIELDS], transaction },
            );
        });

        // Fora da transacao: o bucket nao desfaz se o banco desfizer.
        if (photoChanged) {
            await productImageService.deleteFiles(oldUrls);
        }
        return updated;
    }

    async deleteProduct(id: number) {
        const product = await Product.findByPk(id);
        if (!product) {
            throw new Error("Produto não encontrado.");
        }
        // Nada e apagado do historico. As FKs (RESTRICT) garantem o mesmo no banco.
        const inUse = await OrderItem.count({ where: { productId: id } })
            || await StockMovement.count({ where: { productId: id } });
        if (inUse) {
            throw new ProductInUseError();
        }
        const oldUrls = [product.imageUrl, product.thumbnailUrl];
        // Um pedido pode fechar entre a contagem e o destroy: quem recusa e a FK.
        const result = await product.destroy().catch((error) => {
            throw error instanceof ForeignKeyConstraintError ? new ProductInUseError() : error;
        });
        await productImageService.deleteFiles(oldUrls);
        return result;
    }
}
export default new ProductService();


