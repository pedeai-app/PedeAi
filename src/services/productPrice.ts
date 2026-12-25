import { col, Op, WhereOptions } from "sequelize";
import { Product } from "../models/Product";
import { toCents } from "../utils/money";

type Prices = Pick<Product, "price"> & Partial<Pick<Product, "promotionalPrice">>;

/**
 * Se a promocao vale: ha preco promocional, e ele e menor que o normal.
 *
 * O cadastro ja recusa promocao que nao baixa o preco. A conferencia aqui cobre quem
 * mudou o preco por outro caminho: o cliente nunca paga mais por causa da promocao.
 */
export function isOnSale({ price, promotionalPrice }: Prices): boolean {
    return promotionalPrice != null && toCents(Number(promotionalPrice)) < toCents(Number(price));
}

/**
 * Quanto o site cobra pelo produto hoje. Carrinho e fechamento do pedido usam esta
 * mesma conta, para o cliente nao ver um preco e pagar outro.
 */
export function currentPrice(product: Prices): number {
    return isOnSale(product) ? product.promotionalPrice! : product.price;
}

/** A mesma regra, em forma de filtro para a listagem. `col` usa o nome real da coluna. */
export const ON_SALE_FILTER: WhereOptions = {
    promotionalPrice: { [Op.lt]: col("Product.preco") },
};
