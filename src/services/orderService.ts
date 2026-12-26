import { Order as OrderOption, Transaction, WhereOptions } from "sequelize";
import stockMovementService from "./stockMovementService";
import { StockMovementType } from "../enum/StockMovementType";
import { sequelize } from "../config/database";
import { Cart } from "../models/Cart";
import { CartItem } from "../models/CartItem";
import { Product } from "../models/Product";
import { Order } from "../models/Order";
import { OrderItem } from "../models/OrderItem";
import { Customer } from "../models/Customer";
import { OrderStatus } from "../enum/OrderStatus";
import { PaginationParams } from "../utils/pagination";
import { Category } from "../models/Category";
import { isProductAvailable } from "./productAvailability";
import deliveryService, { Quote } from "./deliveryService";
import { DeliveryAddress } from "./delivery/routingProvider";
import { DeliveryType } from "../enum/DeliveryType";
import { formatAddress } from "../utils/formatAddress";
import addressService from "./addressService";
import storeHoursService from "./storeHoursService";
import { currentPrice } from "./productPrice";
import { toCents } from "../utils/money";
import { OrderStatusChange } from "../models/OrderStatusChange";
import { CancellationReason } from "../enum/CancellationReason";
import { AuditAction } from "../enum/AuditAction";
import { Origin } from "../enum/Origin";
import auditLogService from "./auditLogService";
import { canTransition, ORDER_STATUS_LABELS, OrderStatusError } from "./orderTransitions";
import pushService from "./pushService";
import paymentMethodService from "./paymentMethodService";

export interface StatusChangeInput {
    status: OrderStatus;
    reason?: CancellationReason | null;
    note?: string | null;
}

interface StatusChangeOptions {
    // Status em que o pedido precisa estar; outro responde 409.
    requiredFrom?: OrderStatus;
    // Dono exigido: pedido de outro cliente responde 404, sem revelar que existe.
    ownerId?: number;
    // Acao do log quando nao e a derivada da transicao.
    auditAction?: AuditAction;
    // De onde veio a mudanca; sem ela, API.
    origin?: Origin;
}

// Quem mudou, do jeito que o cliente ve: "voce" ou "a loja", sem nome de operador.
export type HistoryActor = "CUSTOMER" | "STORE";

export interface CustomerHistoryEntry {
    id: string;
    fromStatus: OrderStatus | null;
    toStatus: OrderStatus;
    reason: CancellationReason | null;
    note: string | null;
    actor: HistoryActor;
    createdAt: Date;
}

const HISTORY_ORDER: OrderOption = [
    // Desempate pelo status: registros no mesmo instante (o backfill grava dois
    // com a mesma data quando updatedAt <= createdAt) seguem a ordem do fluxo.
    [{ model: OrderStatusChange, as: "history" }, "createdAt", "ASC"],
    [{ model: OrderStatusChange, as: "history" }, "toStatus", "ASC"],
];

// So duas mudancas sao do cliente: a criacao (inclusive nos registros antigos sem
// autor, do backfill) e o cancelamento do pendente pela rota dele. O resto e da
// loja, mesmo quando o atendente movimenta um pedido feito com a propria conta.
function actorOf(change: OrderStatusChange, customerId: number): HistoryActor {
    if (change.fromStatus === null) {
        return "CUSTOMER";
    }
    const cancelledByCustomer =
        change.createdBy === customerId
        && change.fromStatus === OrderStatus.PENDING
        && change.toStatus === OrderStatus.CANCELLED
        && change.reason === CancellationReason.CUSTOMER_REQUEST;
    return cancelledByCustomer ? "CUSTOMER" : "STORE";
}

export interface CheckoutInput {
    invoiceCpf?: string | null;
    deliveryType?: DeliveryType;
    deliveryAddress?: DeliveryAddress;
    // Endereco salvo do proprio cliente; tem precedencia sobre deliveryAddress.
    addressId?: number;
    paymentMethodId?: string | null;
    // Troco para quanto; so em dinheiro.
    changeFor?: number | null;
}

const PICKUP_ADDRESS = "Retirada na loja";

const brl = (value: number) => `R$ ${value.toFixed(2).replace(".", ",")}`;

// Pedido de entrega so fecha quando a loja entrega ali; mapa fora do ar ou endereco
// nao achado nao travam a venda: o frete fica nulo, a combinar.
function deliveryFeeOrFail(quote: Quote): number | null {
    switch (quote.reason) {
        case "DELIVERY_DISABLED":
            throw new Error("A entrega está desligada no momento. Escolha retirar na loja.");
        case "BELOW_MINIMUM":
            throw new Error(`Faltam ${brl(quote.missingAmount)} para o pedido mínimo da entrega. Complete o pedido ou escolha retirar na loja.`);
        case "OUT_OF_RANGE":
            throw new Error("O endereço está fora da área de entrega. Escolha retirar na loja.");
        default:
            return quote.deliveryFee;
    }
}

export interface OrderFilters {
    status?: OrderStatus;
    customerId?: number;
}

class OrderService {

    async checkout(customerId: number, input: CheckoutInput = {}) {
        // Fora do horario nem olha o carrinho (issue #77).
        await storeHoursService.ensureOpen();

        const invoiceCpf = input.invoiceCpf ?? null;
        const deliveryType = input.deliveryType ?? DeliveryType.DELIVERY;
        let address = deliveryType === DeliveryType.DELIVERY ? input.deliveryAddress : undefined;
        if (deliveryType === DeliveryType.DELIVERY && input.addressId) {
            address = addressService.toDeliveryAddress(await addressService.findOwned(customerId, input.addressId));
        }

        // O mapa e consultado antes da transacao, para a espera nao segurar o lock do
        // estoque. O frete e sempre calculado aqui: valor vindo do cliente nao entra.
        // Carrinho vazio ou abaixo do minimo vai ser recusado de qualquer jeito: nem
        // gasta a cota do mapa. A conta valendo e refeita com lock dentro da transacao.
        // Antes do mapa: forma invalida recusa o pedido sem gastar a cota.
        const payment = await paymentMethodService.resolveForCheckout(input.paymentMethodId ?? null, input.changeFor ?? null);

        const deliveryConfig = deliveryType === DeliveryType.DELIVERY ? await deliveryService.getConfig() : null;
        const estimate = deliveryConfig?.active && address ? await this.cartSubtotal(customerId) : null;
        // Troco abaixo dos proprios produtos vai ser recusado na transacao: nem mede.
        const changeTooLow = payment.changeFor !== null && estimate !== null && payment.changeFor < estimate;
        const worthMeasuring = estimate !== null && estimate >= deliveryConfig!.minOrderAmount && !changeTooLow;
        const route = worthMeasuring ? await deliveryService.measure(deliveryConfig!, address!) : null;

        const placed = await sequelize.transaction(async (transaction) => {

            const customer = await Customer.findByPk(customerId, { transaction });

            if (!customer) {
                throw new Error("Cliente não encontrado");
            }

            const cart = await Cart.findOne({
                where: { customerId },
                include: [{ model: CartItem }],
                transaction,
            });

            if (!cart) {
                throw new Error("Carrinho não encontrado");
            }

            // Em ordem de produto: todo lugar que trava varios produtos (checkout,
            // cancelamento, importacao do PDV) trava na mesma ordem, senao duas
            // transacoes cruzadas esperam uma pela outra (deadlock).
            const items = [...((cart.get('items') as CartItem[]) ?? [])].sort((a, b) => a.productId - b.productId);

            if (!items || items.length === 0) {
                throw new Error("Carrinho vazio");
            }

            let totalAmount = 0;
            const stockUpdates: { product: Product; quantity: number }[] = [];

            // Valida estoque (com lock de linha) e calcula o total
            for (const item of items) {
                // Com o custo: ele e copiado para o item, como o preco.
                const product = await Product.scope("withCost").findByPk(item.productId, {
                    transaction,
                    lock: Transaction.LOCK.UPDATE,
                });

                if (!product) {
                    throw new Error(`Produto ${item.productId} não encontrado.`);
                }

                // A categoria vem numa consulta separada, e nao num include no
                // findByPk acima: aquele trava a linha com FOR UPDATE, e o Postgres
                // recusa FOR UPDATE aplicado ao lado anulavel de um outer join.
                //
                // O item entrou no carrinho enquanto estava a venda. Se o produto ou
                // a categoria foram desativados depois, o pedido nao pode fechar com
                // ele — e o nome vai na mensagem para o cliente saber qual tirar.
                const category = product.categoryId
                    ? await Category.findByPk(product.categoryId, { transaction })
                    : null;

                if (!isProductAvailable(product, category)) {
                    throw new Error(`"${product.name}" não está mais disponível. Remova do carrinho para continuar.`);
                }

                if (product.stock < item.quantity) {
                    throw new Error(`Estoque insuficiente para o produto "${product.name}".`);
                }

                // Preco de hoje, nao o de quando o item entrou no carrinho.
                totalAmount += Number(currentPrice(product)) * item.quantity;
                stockUpdates.push({ product, quantity: item.quantity });
            }

            const productsSubtotal = toCents(totalAmount);

            // A forma pode ter sido desativada enquanto o mapa respondia.
            const confirmed = await paymentMethodService.resolveForCheckout(
                input.paymentMethodId ?? null, input.changeFor ?? null, transaction,
            );
            // Troco abaixo dos produtos e recusado antes de olhar a rota: nesse caso o
            // mapa nem foi consultado, e a falta da rota nao e carrinho mudado.
            if (confirmed.changeFor !== null && confirmed.changeFor < productsSubtotal) {
                throw new Error(`O troco deve ser para um valor igual ou maior que o total (${brl(productsSubtotal)}).`);
            }
            let deliveryAddress = PICKUP_ADDRESS;
            let deliveryFee: number | null = 0;

            if (deliveryType === DeliveryType.DELIVERY) {
                // Sem endereco estruturado vale o do cadastro, e o frete fica a combinar.
                deliveryAddress = address ? formatAddress(address) : customer.address?.trim();
                if (!deliveryAddress) {
                    throw new Error("Informe o endereço de entrega ou escolha retirar na loja.");
                }
                // O carrinho mudou entre a estimativa e o lock e agora alcanca o minimo:
                // sem rota medida, o pedido fecharia sem frete e sem conferir o raio.
                const mustMeasure = address && deliveryConfig?.active
                    && productsSubtotal >= deliveryConfig.minOrderAmount;
                if (mustMeasure && !route) {
                    throw new Error("O carrinho mudou enquanto o pedido fechava. Tente de novo.");
                }
                deliveryFee = deliveryFeeOrFail(deliveryService.price(deliveryConfig, productsSubtotal, route));
            }

            const orderTotal = toCents(productsSubtotal + (deliveryFee ?? 0));
            // Comparado com o total desta transacao, com o preco de agora. Frete a combinar
            // nao entra: a loja confere o troco quando acertar o frete.
            if (confirmed.changeFor !== null && confirmed.changeFor < orderTotal) {
                throw new Error(`O troco deve ser para um valor igual ou maior que o total (${brl(orderTotal)}).`);
            }

            const order = await Order.create(
                {
                    customerId,
                    // Retrato do momento do fechamento do pedido.
                    customerName: customer.name,
                    deliveryAddress,
                    // CPF pedido na nota desta venda; nao mexe no cadastro.
                    invoiceCpf,
                    status: OrderStatus.PENDING,
                    deliveryType,
                    productsSubtotal,
                    deliveryFee,
                    // Frete a combinar nao entra: o total fica so com os produtos ate a loja confirmar.
                    totalAmount: orderTotal,
                    paymentMethodId: confirmed.method?.id ?? null,
                    paymentMethodName: confirmed.method?.name ?? null,
                    paymentBaseType: confirmed.method?.baseType ?? null,
                    changeFor: confirmed.changeFor,
                },
                {
                    fields: [
                        "customerId", "customerName", "deliveryAddress", "invoiceCpf", "status",
                        "deliveryType", "productsSubtotal", "deliveryFee", "totalAmount",
                        "paymentMethodId", "paymentMethodName", "paymentBaseType", "changeFor",
                    ],
                    transaction,
                }
            );

            await OrderStatusChange.create(
                {
                    orderId: order.id,
                    fromStatus: null,
                    toStatus: OrderStatus.PENDING,
                    createdBy: customerId,
                    origin: Origin.API,
                },
                { transaction },
            );

            await OrderItem.bulkCreate(
                stockUpdates.map(({ product, quantity }) => ({
                    orderId: order.id,
                    productId: product.id,
                    quantity,
                    unitPrice: currentPrice(product),
                    unitCost: product.averageCost ?? null,
                })),
                { fields: ["orderId", "productId", "quantity", "unitPrice", "unitCost"], transaction }
            );

            // Baixa de estoque, com a movimentacao de cada produto.
            for (const { product, quantity } of stockUpdates) {
                await stockMovementService.apply(
                    product,
                    { type: StockMovementType.ORDER_PLACED, quantity: -quantity, orderId: order.id, createdBy: customerId },
                    transaction,
                );
            }

            await CartItem.destroy({
                where: { cartId: cart.id },
                transaction,
            });

            return order;
        });

        // Depois do commit: pedido desfeito nao avisa ninguem, e aviso que falha nao desfaz o pedido.
        pushService.notifyOrderPlaced(placed);
        return placed;
    }

    // Estimativa sem lock, so para decidir se vale consultar o mapa; null sem itens.
    // Arredondada como o subtotal da transacao, para os dois concordarem no limite.
    private async cartSubtotal(customerId: number): Promise<number | null> {
        const cart = await Cart.findOne({
            where: { customerId },
            include: [{ model: CartItem, include: [Product] }],
        });
        const items = (cart?.get('items') as CartItem[] | undefined) ?? [];
        if (!items.length) return null;

        // get(): o campo `product!` da classe encobre o que o include carrega.
        return toCents(items.reduce((sum, item) => {
            const product = item.get('product') as Product | undefined;
            return sum + (product ? Number(currentPrice(product)) : 0) * item.quantity;
        }, 0));
    }

    async listOrders({ limit, offset }: PaginationParams, filters: OrderFilters = {}) {
        const where: WhereOptions = {};

        if (filters.status !== undefined) {
            Object.assign(where, { status: filters.status });
        }

        if (filters.customerId !== undefined) {
            Object.assign(where, { customerId: filters.customerId });
        }

        return await Order.findAndCountAll({
            where,
            include: [
                { model: Customer, attributes: ["id", "name", "email"] },
                { model: OrderItem, include: [Product] },
            ],
            limit,
            offset,
            order: [["id", "DESC"]],
            distinct: true,
        });
    }


    async getOrderById(orderId: number) {
        const order = await Order.findByPk(orderId, {
            include: [
                { model: Customer, attributes: ["id", "name", "email", "phone"] },
                { model: OrderItem, include: [Product] },
                {
                    model: OrderStatusChange,
                    as: "history",
                    include: [{ model: Customer, as: "author", attributes: ["id", "name"] }],
                },
            ],
            order: HISTORY_ORDER,
        });

        if (!order) {
            throw new OrderStatusError("NOT_FOUND", "Pedido não encontrado.");
        }

        return order;
    }

    // Contador do menu do painel. Usa o indice parcial pedidos_pendentes.
    async countPending(): Promise<number> {
        return Order.count({ where: { status: OrderStatus.PENDING } });
    }


    async listCustomerOrders(customerId: number, { limit, offset }: PaginationParams) {
        return await Order.findAndCountAll({
            where: { customerId },
            include: [{ model: OrderItem, include: [Product] }],
            limit,
            offset,
            order: [["id", "DESC"]],
            distinct: true,
        });
    }

    // Pedido do proprio cliente com a linha do tempo. O autor vira "voce" ou
    // "loja": o cliente nao ve o nome do operador. De outro cliente: 404.
    async getCustomerOrder(customerId: number, orderId: number) {
        const order = await Order.findOne({
            where: { id: orderId, customerId },
            include: [
                { model: OrderItem, include: [Product] },
                { model: OrderStatusChange, as: "history" },
            ],
            order: HISTORY_ORDER,
        });

        if (!order) {
            throw new OrderStatusError("NOT_FOUND", "Pedido não encontrado.");
        }

        const history: CustomerHistoryEntry[] = (order.history ?? []).map((change) => ({
            id: change.id,
            fromStatus: change.fromStatus,
            toStatus: change.toStatus,
            reason: change.reason,
            note: change.note,
            actor: actorOf(change, customerId),
            createdAt: change.createdAt,
        }));

        return { ...order.toJSON(), history };
    }

    // Cancelamento pelo cliente (ADR-0005 §2.4): so enquanto pendente, motivo fixo.
    // Disputa com o aceite da loja: quem trava o pedido primeiro ganha, o outro 409.
    async cancelByCustomer(customerId: number, orderId: number, note?: string | null) {
        return this.changeStatus(
            orderId,
            { status: OrderStatus.CANCELLED, reason: CancellationReason.CUSTOMER_REQUEST, note },
            customerId,
            { requiredFrom: OrderStatus.PENDING, ownerId: customerId, auditAction: AuditAction.ORDER_CANCELLED_BY_CUSTOMER },
        );
    }

    // Aceite da loja: so de PENDING. Dois atendentes aceitando ao mesmo tempo dao
    // um 200 e um 409, porque o segundo encontra o pedido ja confirmado.
    async accept(orderId: number, actorId: number) {
        return this.changeStatus(orderId, { status: OrderStatus.CONFIRMED }, actorId, { requiredFrom: OrderStatus.PENDING });
    }

    // Recusa da loja: so de PENDING, sempre com motivo.
    async reject(orderId: number, input: Omit<StatusChangeInput, "status">, actorId: number) {
        return this.changeStatus(orderId, { ...input, status: OrderStatus.CANCELLED }, actorId, { requiredFrom: OrderStatus.PENDING });
    }

    // Mudanca de status pela loja (ADR-0005 §2.1). Trava o pedido, confere a
    // sequencia e grava o historico e o log na mesma transacao. Cancelar devolve o
    // estoque e exige motivo.
    async changeStatus(orderId: number, input: StatusChangeInput, actorId: number, options: StatusChangeOptions = {}) {
        const { requiredFrom, ownerId, auditAction, origin = Origin.API } = options;
        const to = input.status;
        const reason = to === OrderStatus.CANCELLED ? input.reason ?? null : null;
        const note = input.note?.trim() || null;

        // O validator ja barra; repetido aqui porque o service e a fronteira da regra.
        if (to === OrderStatus.CANCELLED && !reason) {
            throw new OrderStatusError("INVALID", "Informe o motivo do cancelamento.");
        }
        if (reason === CancellationReason.OTHER && !note) {
            throw new OrderStatusError("INVALID", "Descreva o motivo na observação.");
        }

        let from: OrderStatus | undefined;
        const changed = await sequelize.transaction(async (transaction) => {
            const where: WhereOptions<Order> = ownerId === undefined ? { id: orderId } : { id: orderId, customerId: ownerId };
            const order = await Order.findOne({
                where,
                transaction,
                lock: Transaction.LOCK.UPDATE,
            });

            if (!order) {
                throw new OrderStatusError("NOT_FOUND", "Pedido não encontrado.");
            }

            from = order.status;

            if (requiredFrom !== undefined && from !== requiredFrom) {
                throw new OrderStatusError(
                    "CONFLICT",
                    `O pedido não está mais ${ORDER_STATUS_LABELS[requiredFrom]}: está ${ORDER_STATUS_LABELS[from]}.`,
                );
            }
            if (!canTransition(from, to, order.deliveryType)) {
                throw new OrderStatusError(
                    "CONFLICT",
                    `Pedido ${ORDER_STATUS_LABELS[from]} não pode passar para ${ORDER_STATUS_LABELS[to]}.`,
                );
            }

            if (to === OrderStatus.CANCELLED) {
                await this.restock(order.id, actorId, origin, transaction);
            }

            order.status = to;
            await order.save({ transaction });

            await OrderStatusChange.create(
                { orderId: order.id, fromStatus: from, toStatus: to, reason, note, createdBy: actorId, origin },
                { transaction },
            );

            await auditLogService.record(
                {
                    action: auditAction ?? this.auditActionFor(from, to),
                    userId: order.customerId,
                    createdBy: actorId,
                    details: { orderId: order.id, from, to, reason, note },
                    origin,
                },
                transaction,
            );

            return order;
        });

        // Depois do commit, como no checkout.
        pushService.notifyStatusChanged({ order: changed, from: from!, reason, note, actorId, byCustomer: ownerId !== undefined });
        return changed;
    }

    private auditActionFor(from: OrderStatus, to: OrderStatus): AuditAction {
        if (from === OrderStatus.PENDING && to === OrderStatus.CONFIRMED) return AuditAction.ORDER_ACCEPTED;
        if (from === OrderStatus.PENDING && to === OrderStatus.CANCELLED) return AuditAction.ORDER_REJECTED;
        return AuditAction.ORDER_STATUS_CHANGED;
    }

    // Devolve ao estoque o que o pedido baixou, com a movimentacao de cada produto.
    // Trava em ordem de id, a mesma em qualquer cancelamento.
    private async restock(orderId: number, actorId: number, origin: Origin, transaction: Transaction) {
        const items = await OrderItem.findAll({
            where: { orderId },
            order: [["productId", "ASC"]],
            transaction,
        });

        for (const item of items) {
            const product = await Product.findByPk(item.productId, { transaction, lock: Transaction.LOCK.UPDATE });
            if (!product) {
                continue;
            }
            await stockMovementService.apply(
                product,
                { type: StockMovementType.ORDER_CANCELLED, quantity: item.quantity, orderId, createdBy: actorId, origin },
                transaction,
            );
        }
    }

}

export default new OrderService();
