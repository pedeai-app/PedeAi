import { literal, WhereOptions } from "sequelize";
import { Product } from "../models/Product";
import { currentPrice } from "./productPrice";

/** Abaixo desta margem (% do preco) o produto aparece como "pouco ganho". E so mudar aqui. */
export const LOW_MARGIN_PERCENT = 15;

export enum MarginLevel {
    OK = "OK",
    LOW = "LOW",
    LOSS = "LOSS",
}

type PricedProduct = Parameters<typeof currentPrice>[0] & Pick<Product, "averageCost">;

/**
 * Ganho por unidade no preco que o site cobra hoje. Margem e sobre o preco de venda, nao
 * sobre o custo (isso seria markup). Nao desconta imposto, taxa do cartao nem despesa.
 * Sem custo gravado nao ha o que calcular: tudo nulo.
 */
export function marginOf(product: PricedProduct) {
    if (product.averageCost == null) {
        return { averageCost: null, profit: null, margin: null, marginLevel: null };
    }
    // Em centavos inteiros: o nivel tem de bater com o LOW_MARGIN_FILTER no limite.
    const price = Math.round(Number(currentPrice(product)) * 100);
    const profit = price - Math.round(Number(product.averageCost) * 100);
    return {
        averageCost: product.averageCost,
        profit: (profit / 100).toFixed(2),
        margin: price > 0 ? (profit * 100 / price).toFixed(1) : null,
        marginLevel: profit < 0
            ? MarginLevel.LOSS
            : profit * 100 < price * LOW_MARGIN_PERCENT ? MarginLevel.LOW : MarginLevel.OK,
    };
}

// Nomes reais das colunas, como no ON_SALE_FILTER. O preco cobrado repete o isOnSale.
const CHARGED_PRICE = `CASE WHEN "Product"."precoPromocional" > 0 AND "Product"."precoPromocional" < "Product"."preco"
    THEN "Product"."precoPromocional" ELSE "Product"."preco" END`;

/** A mesma regra em forma de filtro: pouco ganho ou prejuizo. Produto sem custo fica de fora. */
export const LOW_MARGIN_FILTER = literal(
    `(${CHARGED_PRICE} - "Product"."custoMedio") * 100 < (${CHARGED_PRICE}) * ${LOW_MARGIN_PERCENT}`,
) as unknown as WhereOptions;
