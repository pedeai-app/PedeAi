import { QueryTypes } from "sequelize";
import { sequelize } from "../config/database";
import { OrderStatus } from "../enum/OrderStatus";
import { PaymentBaseType } from "../enum/PaymentMethod";
import { RefundType } from "../enum/SaleReturn";
import { toCents } from "../utils/money";
import { STORE_TIME_ZONE } from "../utils/storeTime";
import apiTokenService from "./apiTokenService";

// Pedido cancelado nao e venda. Os demais contam desde o PENDING: o painel mostra
// a demanda do periodo, e esperar o DELIVERED esconderia o movimento do dia.
export const REVENUE_STATUSES: readonly OrderStatus[] = Object.values(OrderStatus)
    .filter((status) => status !== OrderStatus.CANCELLED);

// Estoque baixo: ate o estoque minimo do produto (produtos.estoqueMinimo). Produto
// com minimo 0, o padrao de quem ainda nao foi configurado, usa este limiar.
export const LOW_STOCK_THRESHOLD = 5;
const LOW_STOCK_LIMIT_SQL = `CASE WHEN "estoqueMinimo" > 0 THEN "estoqueMinimo" ELSE :threshold END`;

export const TOP_PRODUCTS_LIMIT = 10;

// Quantos produtos cada alerta lista; o total vem a parte, para o painel dizer
// "e mais N" sem trazer o catalogo inteiro.
export const STOCK_ALERT_LIMIT = 50;

// Datas YYYY-MM-DD, as duas inclusive, contadas no fuso da loja.
export interface DateRange {
    from: string;
    to: string;
}

// Intervalo semiaberto [inicio do `from`, inicio do dia seguinte ao `to`), os dois
// no relogio da loja. Comparar a coluna crua, sem funcao em volta, deixa o
// Postgres usar o indice de pedidos(createdAt, status).
const ORDER_IN_RANGE = `
    p."createdAt" >= (CAST(:from AS date)::timestamp AT TIME ZONE :timeZone)
    AND p."createdAt" < ((CAST(:to AS date) + 1)::timestamp AT TIME ZONE :timeZone)`;

// O mesmo intervalo, para o que veio do PDV: conta a hora em que aconteceu no
// balcao (criadoEm), nao a da chegada na API, que atrasa quando o PDV fica offline.
const happenedInRange = (alias: string) => `
    ${alias}."criadoEm" >= (CAST(:from AS date)::timestamp AT TIME ZONE :timeZone)
    AND ${alias}."criadoEm" < ((CAST(:to AS date) + 1)::timestamp AT TIME ZONE :timeZone)`;

interface CountAmountRow {
    count: number;
    amount: string;
}

interface TypeAmountRow<T> {
    type: T;
    amount: string;
}

// Um zero para cada valor do enum: o painel nao precisa adivinhar o que faltou.
function amountsByType<T extends string>(types: T[], rows: TypeAmountRow<T>[]): Record<T, number> {
    const totals = Object.fromEntries(types.map((type) => [type, 0])) as Record<T, number>;
    for (const row of rows) {
        totals[row.type] = toCents(Number(row.amount));
    }
    return totals;
}

interface RevenueRow {
    orderCount: number;
    products: string;
    deliveryFees: string;
    total: string;
}

interface MarginRow {
    items: number;
    itemsWithCost: number;
    revenueWithCost: string;
    cost: string;
}

interface StatusRow {
    status: OrderStatus;
    count: number;
}

interface TopProductRow {
    productId: number;
    name: string;
    quantity: number;
    revenue: string;
}

interface StockRow {
    id: number;
    name: string;
    stock: number;
    minStock: number;
    total: number;
}

class ReportService {

    // Tudo agregado no banco: nenhuma consulta traz pedido para a memoria.
    async dashboard(range: DateRange) {
        const replacements = {
            ...range,
            timeZone: STORE_TIME_ZONE,
            revenueStatuses: [...REVENUE_STATUSES],
        };

        // Produtos: pedido anterior a entrega no checkout nao tem subtotal, e o
        // total dele era so de produtos. Frete nulo e "a combinar" e nao entrou
        // no total, por isso conta como zero.
        const [
            revenue, byStatus, topProducts, outOfStock, lowStock, withoutImage, margin, lastPosSync,
            counterSales, counterReturns, counterPayments, counterRefunds,
        ] = await Promise.all([
            this.select<RevenueRow>(`
                SELECT COUNT(*)::int AS "orderCount",
                       COALESCE(SUM(COALESCE(p."subtotalProdutos", p."valorTotal")), 0) AS "products",
                       COALESCE(SUM(COALESCE(p."taxaEntrega", 0)), 0) AS "deliveryFees",
                       COALESCE(SUM(p."valorTotal"), 0) AS "total"
                  FROM pedidos p
                 WHERE ${ORDER_IN_RANGE}
                   AND p.status IN (:revenueStatuses)`, replacements),

            this.select<StatusRow>(`
                SELECT p.status AS "status", COUNT(*)::int AS "count"
                  FROM pedidos p
                 WHERE ${ORDER_IN_RANGE}
                 GROUP BY p.status`, replacements),

            this.select<TopProductRow>(`
                SELECT i."produtoId" AS "productId",
                       pr.nome AS "name",
                       SUM(i.quantidade)::int AS "quantity",
                       SUM(i.quantidade * i."precoUnitario") AS "revenue"
                  FROM itens_pedido i
                  JOIN pedidos p ON p.id = i."pedidoId"
                  JOIN produtos pr ON pr.id = i."produtoId"
                 WHERE ${ORDER_IN_RANGE}
                   AND p.status IN (:revenueStatuses)
                 GROUP BY i."produtoId", pr.nome
                 ORDER BY SUM(i.quantidade) DESC, pr.nome ASC
                 LIMIT :limit`, { ...replacements, limit: TOP_PRODUCTS_LIMIT }),

            this.stockAlert(`estoque <= 0`),
            this.stockAlert(`estoque > 0 AND estoque <= ${LOW_STOCK_LIMIT_SQL}`),

            this.select<{ count: number }>(`
                SELECT COUNT(*)::int AS "count"
                  FROM produtos
                 WHERE ativo AND ("imagemUrl" IS NULL OR "imagemUrl" = '')`),

            // Margem so sobre os itens com custo (copiado no checkout): somar a venda
            // de um item sem custo como lucro inflaria a margem.
            this.select<MarginRow>(`
                SELECT COUNT(*)::int AS "items",
                       COUNT(i."custoUnitario")::int AS "itemsWithCost",
                       COALESCE(SUM(i.quantidade * i."precoUnitario") FILTER (WHERE i."custoUnitario" IS NOT NULL), 0) AS "revenueWithCost",
                       COALESCE(SUM(i.quantidade * i."custoUnitario"), 0) AS "cost"
                  FROM itens_pedido i
                  JOIN pedidos p ON p.id = i."pedidoId"
                 WHERE ${ORDER_IN_RANGE}
                   AND p.status IN (:revenueStatuses)`, replacements),

            apiTokenService.lastPosSync(),

            // Balcao: a venda conta no dia em que aconteceu, e a devolucao no dia dela,
            // mesmo quando desfaz venda de outro periodo (como o caixa enxerga).
            this.select<CountAmountRow>(`
                SELECT COUNT(*)::int AS "count", COALESCE(SUM(v."valorTotal"), 0) AS "amount"
                  FROM vendas v
                 WHERE ${happenedInRange("v")}`, replacements),

            this.select<CountAmountRow>(`
                SELECT COUNT(*)::int AS "count", COALESCE(SUM(d."valorTotal"), 0) AS "amount"
                  FROM devolucoes d
                 WHERE ${happenedInRange("d")}`, replacements),

            // valor, nao valorRecebido: o troco voltou para o cliente.
            this.select<TypeAmountRow<PaymentBaseType>>(`
                SELECT pg."tipoBase" AS "type", SUM(pg.valor) AS "amount"
                  FROM pagamentos_venda pg
                  JOIN vendas v ON v.id = pg."vendaId"
                 WHERE ${happenedInRange("v")}
                 GROUP BY pg."tipoBase"`, replacements),

            this.select<TypeAmountRow<RefundType>>(`
                SELECT r.tipo AS "type", SUM(r.valor) AS "amount"
                  FROM reembolsos_devolucao r
                  JOIN devolucoes d ON d.id = r."devolucaoId"
                 WHERE ${happenedInRange("d")}
                 GROUP BY r.tipo`, replacements),
        ]);

        const totals = revenue[0];
        const total = toCents(Number(totals.total));

        const ordersByStatus = Object.fromEntries(
            Object.values(OrderStatus).map((status) => [status, 0]),
        ) as Record<OrderStatus, number>;
        for (const row of byStatus) {
            ordersByStatus[row.status] = row.count;
        }

        const sales = counterSales[0];
        const gross = toCents(Number(sales.amount));
        const returned = toCents(Number(counterReturns[0].amount));
        const net = toCents(gross - returned);

        const marginTotals = margin[0];
        const revenueWithCost = toCents(Number(marginTotals.revenueWithCost));
        const cost = toCents(Number(marginTotals.cost));
        const grossProfit = toCents(revenueWithCost - cost);

        return {
            period: { ...range, timeZone: STORE_TIME_ZONE },
            online: {
                revenue: {
                    products: toCents(Number(totals.products)),
                    deliveryFees: toCents(Number(totals.deliveryFees)),
                    total,
                },
                orderCount: totals.orderCount,
                averageTicket: totals.orderCount > 0 ? toCents(total / totals.orderCount) : 0,
                ordersByStatus,
                topProducts: topProducts.map((row) => ({
                    productId: row.productId,
                    name: row.name,
                    quantity: row.quantity,
                    revenue: toCents(Number(row.revenue)),
                })),
                margin: {
                    revenueWithCost,
                    cost,
                    grossProfit,
                    // Em pontos percentuais, uma casa; nulo sem venda com custo.
                    marginPercent: revenueWithCost > 0 ? Math.round((grossProfit / revenueWithCost) * 1000) / 10 : null,
                    items: marginTotals.items,
                    itemsWithCost: marginTotals.itemsWithCost,
                    coveragePercent: marginTotals.items > 0
                        ? Math.round((marginTotals.itemsWithCost / marginTotals.items) * 1000) / 10
                        : null,
                },
            },
            stockAlerts: {
                lowStockThreshold: LOW_STOCK_THRESHOLD,
                outOfStock,
                lowStock,
            },
            productsWithoutImage: withoutImage[0].count,
            // Vendas do balcao que o PDV ja mandou. A ultima sincronizacao fica fora do
            // periodo: diz se estes numeros estao em dia.
            pdv: {
                lastSyncAt: lastPosSync,
                revenue: { gross, returns: returned, net },
                saleCount: sales.count,
                returnCount: counterReturns[0].count,
                averageTicket: sales.count > 0 ? toCents(gross / sales.count) : 0,
                byPaymentType: amountsByType(Object.values(PaymentBaseType), counterPayments),
                refundsByType: amountsByType(Object.values(RefundType), counterRefunds),
            },
            // Online mais balcao: o faturamento da loja inteira no periodo.
            combined: {
                revenue: toCents(total + net),
                salesCount: totals.orderCount + sales.count,
            },
        };
    }

    // Produtos ativos na condicao, do menor estoque para o maior. O COUNT(*) OVER()
    // devolve o total junto, numa consulta so.
    private async stockAlert(condition: string) {
        const rows = await this.select<StockRow>(`
            SELECT id AS "id", nome AS "name", estoque AS "stock", "estoqueMinimo" AS "minStock",
                   COUNT(*) OVER()::int AS "total"
              FROM produtos
             WHERE ativo AND ${condition}
             ORDER BY estoque ASC, nome ASC
             LIMIT :limit`, { threshold: LOW_STOCK_THRESHOLD, limit: STOCK_ALERT_LIMIT });

        return {
            total: rows[0]?.total ?? 0,
            items: rows.map(({ id, name, stock, minStock }) => ({ id, name, stock, minStock })),
        };
    }

    private select<T extends object>(sql: string, replacements: Record<string, unknown> = {}) {
        return sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT });
    }
}

export default new ReportService();
