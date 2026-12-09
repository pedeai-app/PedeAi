// Por que o pedido foi recusado ou cancelado (ADR-0005 §2.3). Lista fixa para o
// painel contar as perdas por motivo; o detalhe vai na observacao.
export enum CancellationReason {
    OUT_OF_STOCK = 'OUT_OF_STOCK',
    OUTSIDE_DELIVERY_AREA = 'OUTSIDE_DELIVERY_AREA',
    STORE_CLOSED = 'STORE_CLOSED',
    PAYMENT_ISSUE = 'PAYMENT_ISSUE',
    CUSTOMER_REQUEST = 'CUSTOMER_REQUEST',
    OTHER = 'OTHER',
}

// Observacao mostrada ao cliente; o limite e o da coluna.
export const CANCELLATION_NOTE_MAX = 500;
