import { OrderStatus } from "../enum/OrderStatus";
import { DeliveryType } from "../enum/DeliveryType";

// Sequencia do pedido online (ADR-0005 §2.1). O pedido nasce PENDING, a loja aceita
// ou recusa, e dali avanca um passo por vez. Retirada no balcao nao sai para
// entrega: vai de CONFIRMED ou PREPARING direto para DELIVERED ("retirado").
// Cancelar vale de qualquer status ainda aberto; DELIVERED e CANCELLED sao finais.
const DELIVERY_FLOW: Record<OrderStatus, readonly OrderStatus[]> = {
    [OrderStatus.PENDING]: [OrderStatus.CONFIRMED, OrderStatus.CANCELLED],
    [OrderStatus.CONFIRMED]: [OrderStatus.PREPARING, OrderStatus.CANCELLED],
    [OrderStatus.PREPARING]: [OrderStatus.OUT_FOR_DELIVERY, OrderStatus.CANCELLED],
    [OrderStatus.OUT_FOR_DELIVERY]: [OrderStatus.DELIVERED, OrderStatus.CANCELLED],
    [OrderStatus.DELIVERED]: [],
    [OrderStatus.CANCELLED]: [],
};

const PICKUP_FLOW: Record<OrderStatus, readonly OrderStatus[]> = {
    ...DELIVERY_FLOW,
    [OrderStatus.CONFIRMED]: [OrderStatus.PREPARING, OrderStatus.DELIVERED, OrderStatus.CANCELLED],
    [OrderStatus.PREPARING]: [OrderStatus.DELIVERED, OrderStatus.CANCELLED],
};

// Pedido antigo, sem tipo gravado, era sempre entrega.
export function nextStatuses(from: OrderStatus, deliveryType: DeliveryType | null): readonly OrderStatus[] {
    return (deliveryType === DeliveryType.PICKUP ? PICKUP_FLOW : DELIVERY_FLOW)[from];
}

export function canTransition(from: OrderStatus, to: OrderStatus, deliveryType: DeliveryType | null): boolean {
    return nextStatuses(from, deliveryType).includes(to);
}

// Rotulos para as mensagens de erro, que o lojista le no painel.
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
    [OrderStatus.PENDING]: "pendente",
    [OrderStatus.CONFIRMED]: "confirmado",
    [OrderStatus.PREPARING]: "em preparo",
    [OrderStatus.OUT_FOR_DELIVERY]: "saiu para entrega",
    [OrderStatus.DELIVERED]: "entregue",
    [OrderStatus.CANCELLED]: "cancelado",
};

/**
 * Falha de regra na mudanca de status. O service diz o motivo; o controller
 * escolhe o status HTTP (NOT_FOUND 404, CONFLICT 409, INVALID 400).
 */
export type OrderStatusErrorReason = "NOT_FOUND" | "CONFLICT" | "INVALID";

export class OrderStatusError extends Error {
    constructor(readonly reason: OrderStatusErrorReason, message: string) {
        super(message);
    }
}
