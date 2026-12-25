import { col, Op, WhereOptions } from "sequelize";
import { Product } from "../models/Product";
import { toCents } from "../utils/money";

type Prices = Pick<Product, "price"> & Partial<Pick<Product, "promotionalPrice">>;

/**
 * Se a promocao vale: ha preco promocional, maior que zero, e ele e menor que o normal.
 *
 * O cadastro ja recusa promocao que nao baixa o preco. A conferencia aqui cobre quem
 * mudou o preco por outro caminho: o cliente nunca paga mais por causa da promocao.
 */
export function isOnSale({ price, promotionalPrice }: Prices): boolean {
    const promotional = toCents(Number(promotionalPrice ?? 0));
    return promotional > 0 && promotional < toCents(Number(price));
}

/**
 * Quanto o site cobra pelo produto hoje. Carrinho e fechamento do pedido usam esta
 * mesma conta, para o cliente nao ver um preco e pagar outro.
 */
export function currentPrice(product: Prices): number {
    return isOnSale(product) ? product.promotionalPrice! : product.price;
}

/**
 * Quanto o balcao cobra hoje: o preco promocional so entra se a promocao vale la.
 * `regularPrice` traz o preco normal quando ha desconto, para o PDV mostrar o "de"; sem
 * desconto e nulo.
 */
export function counterPrices(product: Prices & Pick<Product, "promotionAtCounter">) {
    return product.promotionAtCounter && isOnSale(product)
        ? { price: product.promotionalPrice!, regularPrice: product.price }
        : { price: product.price, regularPrice: null };
}

/** A mesma regra, em forma de filtro para a listagem. `col` usa o nome real da coluna. */
export const ON_SALE_FILTER: WhereOptions = {
    promotionalPrice: { [Op.gt]: 0, [Op.lt]: col("Product.preco") },
};
