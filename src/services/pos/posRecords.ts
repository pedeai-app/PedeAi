import { CashMovementType } from "../../enum/CashMovementType";
import { PaymentBaseType } from "../../enum/PaymentMethod";
import { RefundType, ReturnDestination } from "../../enum/SaleReturn";
import { MAX_ID } from "../../validators/deliveryValidator";
import { MAX_STOCK } from "../../utils/stockLimits";

// O que o PDV manda, registro a registro. A leitura e feita aqui, e nao no validator
// da rota, porque um registro ruim nao pode barrar os outros do mesmo lote: ele volta
// REJECTED e a fila do balcao segue.

export enum PosRecordType {
    CASH_SESSION = "CASH_SESSION",
    CASH_MOVEMENT = "CASH_MOVEMENT",
    SALE = "SALE",
    SALE_RETURN = "SALE_RETURN",
    CASH_CLOSING = "CASH_CLOSING",
}

export class PosRecordError extends Error {}

interface BaseRecord {
    id: string;
    operatorId: number;
    occurredAt: Date;
}

export interface CashSessionRecord extends BaseRecord {
    openingFloat: string;
}

export interface CashMovementRecord extends BaseRecord {
    sessionId: string;
    type: CashMovementType;
    amount: string;
    reason: string;
}

export interface CashClosingRecord extends BaseRecord {
    sessionId: string;
    countedAmount: string;
    expectedAmount: string;
    difference: string;
    differenceReason: string | null;
}

export interface SaleItemRecord {
    id: string;
    stockMovementId: string;
    productId: number;
    productName: string;
    quantity: number;
    unitPrice: string;
    unitCost: string | null;
}

export interface SalePaymentRecord {
    id: string;
    paymentMethodId: string;
    methodName: string;
    baseType: PaymentBaseType;
    feePercentage: string;
    amount: string;
    receivedAmount: string;
    changeAmount: string;
}

export interface SaleRecord extends BaseRecord {
    sessionId: string;
    totalAmount: string;
    items: SaleItemRecord[];
    payments: SalePaymentRecord[];
}

export interface SaleReturnItemRecord {
    id: string;
    saleItemId: string;
    quantity: number;
    destination: ReturnDestination;
    // A entrada RETURN de todo item; a saida LOSS so quando ele vira perda.
    returnStockMovementId: string;
    lossStockMovementId: string | null;
}

export interface RefundRecord {
    id: string;
    type: RefundType;
    amount: string;
    customerName: string | null;
    customerContact: string | null;
    pixKey: string | null;
}

export interface SaleReturnRecord extends BaseRecord {
    sessionId: string;
    saleId: string;
    reason: string;
    totalAmount: string;
    authorizedBy: number;
    items: SaleReturnItemRecord[];
    refunds: RefundRecord[];
}

type Fields = Record<string, unknown>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;
// O relogio do balcao pode estar errado; fora desta faixa o relatorio perderia o sentido.
const OLDEST = Date.UTC(2026, 0, 1);
const CLOCK_TOLERANCE_MS = 24 * 60 * 60 * 1000;

const MAX_ITEMS = 500;
const MAX_PAYMENTS = 20;
// 100,00%, o teto do cadastro da forma de pagamento.
const MAX_FEE_CENTS = 100_00;

export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

function fail(field: string): never {
    throw new PosRecordError(`Campo inválido: ${field}.`);
}

function object(value: unknown, field: string): Fields {
    if (typeof value !== "object" || value === null || Array.isArray(value)) fail(field);
    return value as Fields;
}

const uuid = (fields: Fields, name: string) => (isUuid(fields[name]) ? (fields[name] as string).toLowerCase() : fail(name));

function integer(fields: Fields, name: string, max: number): number {
    const value = fields[name];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) fail(name);
    return value as number;
}

function text(fields: Fields, name: string, max: number): string {
    const value = fields[name];
    if (typeof value !== "string" || !value.trim() || value.length > max || value.includes("\0")) fail(name);
    return value as string;
}

function oneOf<T extends string>(fields: Fields, name: string, values: readonly T[]): T {
    return values.includes(fields[name] as T) ? (fields[name] as T) : fail(name);
}

// Dinheiro viaja como texto com duas casas ("12.50"), para nao passar por ponto flutuante.
function money(fields: Fields, name: string, { digits = 8, signed = false } = {}): string {
    const value = fields[name];
    const pattern = new RegExp(`^${signed ? "-?" : ""}\\d{1,${digits}}\\.\\d{2}$`);
    if (typeof value !== "string" || !pattern.test(value)) fail(name);
    return value as string;
}

export const cents = (value: string) => Math.round(Number(value) * 100);

function base(fields: Fields): BaseRecord {
    const occurredAt = fields.occurredAt;
    if (typeof occurredAt !== "string" || !ISO_INSTANT.test(occurredAt)) fail("occurredAt");
    const date = new Date(occurredAt as string);
    if (Number.isNaN(date.getTime()) || date.getTime() < OLDEST || date.getTime() > Date.now() + CLOCK_TOLERANCE_MS) {
        fail("occurredAt");
    }
    return { id: uuid(fields, "id"), operatorId: integer(fields, "operatorId", MAX_ID), occurredAt: date };
}

export function readCashSession(fields: Fields): CashSessionRecord {
    return { ...base(fields), openingFloat: money(fields, "openingFloat") };
}

export function readCashMovement(fields: Fields): CashMovementRecord {
    const amount = money(fields, "amount");
    if (cents(amount) === 0) fail("amount");
    return {
        ...base(fields),
        sessionId: uuid(fields, "sessionId"),
        type: oneOf(fields, "type", Object.values(CashMovementType)),
        amount,
        reason: text(fields, "reason", 500),
    };
}

export function readCashClosing(fields: Fields): CashClosingRecord {
    const record = {
        ...base(fields),
        sessionId: uuid(fields, "sessionId"),
        countedAmount: money(fields, "countedAmount"),
        expectedAmount: money(fields, "expectedAmount", { signed: true }),
        difference: money(fields, "difference", { signed: true }),
        differenceReason: fields.differenceReason == null ? null : text(fields, "differenceReason", 500),
    };
    if (cents(record.countedAmount) - cents(record.expectedAmount) !== cents(record.difference)) {
        throw new PosRecordError("A diferença não bate com o valor contado e o esperado.");
    }
    if (cents(record.difference) !== 0 && record.differenceReason === null) {
        throw new PosRecordError("Informe o motivo da diferença do caixa.");
    }
    return record;
}

function readSaleItem(value: unknown): SaleItemRecord {
    const fields = object(value, "items");
    return {
        id: uuid(fields, "id"),
        stockMovementId: uuid(fields, "stockMovementId"),
        productId: integer(fields, "productId", MAX_ID),
        productName: text(fields, "productName", 255),
        quantity: integer(fields, "quantity", MAX_STOCK),
        unitPrice: money(fields, "unitPrice"),
        unitCost: fields.unitCost == null ? null : money(fields, "unitCost"),
    };
}

function readSalePayment(value: unknown): SalePaymentRecord {
    const fields = object(value, "payments");
    const payment = {
        id: uuid(fields, "id"),
        paymentMethodId: uuid(fields, "paymentMethodId"),
        methodName: text(fields, "methodName", 60),
        baseType: oneOf(fields, "baseType", Object.values(PaymentBaseType)),
        feePercentage: money(fields, "feePercentage", { digits: 3 }),
        amount: money(fields, "amount"),
        receivedAmount: money(fields, "receivedAmount"),
        changeAmount: money(fields, "changeAmount"),
    };
    if (cents(payment.feePercentage) > MAX_FEE_CENTS) fail("feePercentage");
    if (payment.baseType !== PaymentBaseType.CASH && cents(payment.changeAmount) !== 0) {
        throw new PosRecordError("Só pagamento em dinheiro tem troco.");
    }
    const paid = cents(payment.amount);
    if (paid === 0 || cents(payment.receivedAmount) - cents(payment.changeAmount) !== paid) {
        throw new PosRecordError("O pagamento não bate com o valor recebido e o troco.");
    }
    return payment;
}

function list(fields: Fields, name: string, max: number): unknown[] {
    const value = fields[name];
    if (!Array.isArray(value) || value.length < 1 || value.length > max) fail(name);
    return value as unknown[];
}

export function readSale(fields: Fields): SaleRecord {
    const sale = {
        ...base(fields),
        sessionId: uuid(fields, "sessionId"),
        totalAmount: money(fields, "totalAmount", { digits: 10 }),
        items: list(fields, "items", MAX_ITEMS).map(readSaleItem),
        payments: list(fields, "payments", MAX_PAYMENTS).map(readSalePayment),
    };
    if (new Set(sale.items.map((item) => item.productId)).size !== sale.items.length) {
        throw new PosRecordError("Produto repetido na venda.");
    }
    const total = cents(sale.totalAmount);
    const itemsTotal = sale.items.reduce((sum, item) => sum + cents(item.unitPrice) * item.quantity, 0);
    const paid = sale.payments.reduce((sum, payment) => sum + cents(payment.amount), 0);
    if (itemsTotal !== total || paid !== total) {
        throw new PosRecordError("O total da venda não bate com os itens e os pagamentos.");
    }
    return sale;
}

function readSaleReturnItem(value: unknown): SaleReturnItemRecord {
    const fields = object(value, "items");
    const destination = oneOf(fields, "destination", Object.values(ReturnDestination));
    const loss = destination === ReturnDestination.LOSS;
    if (!loss && fields.lossStockMovementId != null) fail("lossStockMovementId");
    return {
        id: uuid(fields, "id"),
        saleItemId: uuid(fields, "saleItemId"),
        quantity: integer(fields, "quantity", MAX_STOCK),
        destination,
        returnStockMovementId: uuid(fields, "returnStockMovementId"),
        lossStockMovementId: loss ? uuid(fields, "lossStockMovementId") : null,
    };
}

// Os limites sao os do PDV: texto maior seria recusado para sempre.
function readRefund(value: unknown): RefundRecord {
    const fields = object(value, "refunds");
    const type = oneOf(fields, "type", Object.values(RefundType));
    const amount = money(fields, "amount");
    if (cents(amount) === 0) fail("amount");
    const pix = type === RefundType.PIX;
    for (const name of ["customerName", "customerContact", "pixKey"]) {
        if (!pix && fields[name] != null) fail(name);
    }
    return {
        id: uuid(fields, "id"),
        type,
        amount,
        customerName: pix ? text(fields, "customerName", 120) : null,
        customerContact: pix ? text(fields, "customerContact", 60) : null,
        pixKey: pix ? text(fields, "pixKey", 140) : null,
    };
}

/**
 * So confere o proprio registro. O que depende da venda (item dela, quanto ja voltou,
 * preco, quanto foi pago no cartao) e conferido na gravacao, com a venda travada.
 */
export function readSaleReturn(fields: Fields): SaleReturnRecord {
    const saleReturn = {
        ...base(fields),
        sessionId: uuid(fields, "sessionId"),
        saleId: uuid(fields, "saleId"),
        reason: text(fields, "reason", 500),
        totalAmount: money(fields, "totalAmount", { digits: 10 }),
        authorizedBy: integer(fields, "authorizedBy", MAX_ID),
        items: list(fields, "items", MAX_ITEMS).map(readSaleReturnItem),
        refunds: list(fields, "refunds", Object.values(RefundType).length).map(readRefund),
    };
    if (cents(saleReturn.totalAmount) === 0) fail("totalAmount");
    if (new Set(saleReturn.items.map((item) => item.saleItemId)).size !== saleReturn.items.length) {
        throw new PosRecordError("Item repetido na devolução.");
    }
    if (new Set(saleReturn.refunds.map((refund) => refund.type)).size !== saleReturn.refunds.length) {
        throw new PosRecordError("Forma de reembolso repetida na devolução.");
    }
    const refunded = saleReturn.refunds.reduce((sum, refund) => sum + cents(refund.amount), 0);
    if (refunded !== cents(saleReturn.totalAmount)) {
        throw new PosRecordError("Os reembolsos não somam o valor da devolução.");
    }
    return saleReturn;
}
