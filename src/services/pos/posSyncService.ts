import { ForeignKeyConstraintError, ModelStatic, Op, Transaction, UniqueConstraintError } from "sequelize";
import { sequelize } from "../../config/database";
import { CashClosing } from "../../models/CashClosing";
import { CashMovement } from "../../models/CashMovement";
import { CashSession } from "../../models/CashSession";
import { Product } from "../../models/Product";
import { Sale } from "../../models/Sale";
import { SaleItem } from "../../models/SaleItem";
import { SalePayment } from "../../models/SalePayment";
import { Refund } from "../../models/Refund";
import { SaleReturn } from "../../models/SaleReturn";
import { SaleReturnItem } from "../../models/SaleReturnItem";
import { PaymentBaseType } from "../../enum/PaymentMethod";
import { RefundType, ReturnDestination } from "../../enum/SaleReturn";
import { Origin } from "../../enum/Origin";
import { StockMovementType } from "../../enum/StockMovementType";
import stockMovementService, { StockMovementError } from "../stockMovementService";
import {
    PosRecordError,
    PosRecordType,
    SaleRecord,
    SaleReturnRecord,
    cents,
    readCashClosing,
    readCashMovement,
    readCashSession,
    readSale,
    readSaleReturn,
} from "./posRecords";

export interface PosRecordInput {
    type: PosRecordType;
    data: Record<string, unknown>;
}

export type PosRecordStatus = "CREATED" | "EXISTING" | "REJECTED";

export interface PosRecordResult {
    id: string;
    status: PosRecordStatus;
    // So no REJECTED: o PDV mostra ao operador.
    message?: string;
}

type Data = Record<string, unknown>;

// A mesma devolucao chegou por outra requisicao enquanto esta esperava a venda destravar.
class AlreadyReceived extends Error {}

const MISSING_REFERENCE = "O registro aponta para um caixa, operador, produto ou forma de pagamento que não existe na API.";

const MODELS: Record<PosRecordType, ModelStatic<CashSession | CashMovement | CashClosing | Sale | SaleReturn>> = {
    [PosRecordType.CASH_SESSION]: CashSession,
    [PosRecordType.CASH_MOVEMENT]: CashMovement,
    [PosRecordType.SALE]: Sale,
    [PosRecordType.SALE_RETURN]: SaleReturn,
    [PosRecordType.CASH_CLOSING]: CashClosing,
};

const authorship = (record: { operatorId: number; occurredAt: Date }) => ({
    createdBy: record.operatorId,
    occurredAt: record.occurredAt,
    origin: Origin.PDV,
});

class PosSyncService {

    /**
     * Grava os registros na ordem em que vieram, cada um na sua transacao. O que ja
     * estava gravado volta EXISTING, sem gravar de novo; o que nunca vai passar volta
     * REJECTED. Falha do banco sobe: o PDV reenvia o lote inteiro depois.
     */
    async receive(records: PosRecordInput[]): Promise<PosRecordResult[]> {
        const results: PosRecordResult[] = [];
        for (const record of records) {
            results.push(await this.receiveOne(record));
        }
        return results;
    }

    private async receiveOne({ type, data }: PosRecordInput): Promise<PosRecordResult> {
        const id = String(data.id).toLowerCase();
        try {
            const created = await sequelize.transaction(async (transaction) => {
                if (await this.exists(type, id, transaction)) {
                    return false;
                }
                await this.insert(type, data, transaction);
                return true;
            });
            return { id, status: created ? "CREATED" : "EXISTING" };
        } catch (error) {
            if (error instanceof AlreadyReceived) {
                return { id, status: "EXISTING" };
            }
            // O mesmo registro em duas requisicoes juntas: a segunda bate na chave.
            if (error instanceof UniqueConstraintError) {
                return (await this.exists(type, id))
                    ? { id, status: "EXISTING" }
                    : { id, status: "REJECTED", message: "Outro registro já usa um destes identificadores." };
            }
            if (error instanceof PosRecordError || error instanceof StockMovementError) {
                return { id, status: "REJECTED", message: error.message };
            }
            if (error instanceof ForeignKeyConstraintError) {
                return { id, status: "REJECTED", message: MISSING_REFERENCE };
            }
            throw error;
        }
    }

    private async exists(type: PosRecordType, id: string, transaction?: Transaction) {
        return (await MODELS[type].count({ where: { id }, transaction })) > 0;
    }

    private async insert(type: PosRecordType, data: Data, transaction: Transaction) {
        switch (type) {
            case PosRecordType.CASH_SESSION: {
                const session = readCashSession(data);
                return CashSession.create(
                    { id: session.id, openingFloat: session.openingFloat, ...authorship(session) },
                    { transaction },
                );
            }
            case PosRecordType.CASH_MOVEMENT: {
                const { id, sessionId, type: movementType, amount, reason, ...author } = readCashMovement(data);
                return CashMovement.create(
                    { id, sessionId, type: movementType, amount, reason, ...authorship(author) },
                    { transaction },
                );
            }
            case PosRecordType.CASH_CLOSING: {
                const { operatorId, occurredAt, ...closing } = readCashClosing(data);
                return CashClosing.create({ ...closing, ...authorship({ operatorId, occurredAt }) }, { transaction });
            }
            case PosRecordType.SALE:
                return this.insertSale(readSale(data), transaction);
            case PosRecordType.SALE_RETURN:
                return this.insertSaleReturn(readSaleReturn(data), transaction);
        }
    }

    // Preco, custo e taxa ficam como o balcao gravou: a venda ja aconteceu, e mudanca
    // de cadastro no meio do caminho nao a altera.
    private async insertSale(sale: SaleRecord, transaction: Transaction) {
        await Sale.create(
            { id: sale.id, sessionId: sale.sessionId, totalAmount: sale.totalAmount, ...authorship(sale) },
            { transaction },
        );
        await SalePayment.bulkCreate(
            sale.payments.map((payment) => ({ ...payment, saleId: sale.id })),
            { transaction },
        );

        // Em ordem de produto, como todo lugar que trava varios (ver checkout).
        const items = [...sale.items].sort((a, b) => a.productId - b.productId);
        for (const { stockMovementId, ...item } of items) {
            const product = await Product.findByPk(item.productId, { transaction, lock: Transaction.LOCK.UPDATE });
            if (!product) {
                throw new PosRecordError(`Produto ${item.productId} não existe na API.`);
            }
            await SaleItem.create({ ...item, saleId: sale.id }, { transaction });
            // criadoEm da movimentacao e a hora da chegada: o saldo depois dela segue essa
            // ordem. A hora da venda esta em vendas.criadoEm.
            await stockMovementService.apply(
                product,
                {
                    id: stockMovementId,
                    type: StockMovementType.SALE,
                    quantity: -item.quantity,
                    saleId: sale.id,
                    createdBy: sale.operatorId,
                    origin: Origin.PDV,
                    allowNegative: true,
                },
                transaction,
            );
        }
    }

    /**
     * O PDV ja conferiu tudo, mas a API confere de novo o que vale para sempre: o item e
     * da venda, o devolvido somado nao passa do vendido, o valor sai do preco gravado na
     * venda e o estorno no cartao nao passa do que foi pago no cartao. A venda fica
     * travada, para duas devolucoes dela nao passarem juntas da conta.
     */
    private async insertSaleReturn(saleReturn: SaleReturnRecord, transaction: Transaction) {
        const sale = await Sale.findByPk(saleReturn.saleId, { transaction, lock: Transaction.LOCK.UPDATE });
        if (!sale) {
            throw new PosRecordError("A venda desta devolução ainda não chegou na API.");
        }
        // Conferido de novo com a venda travada: o reenvio que esperou o lock veria o que a
        // primeira requisicao gravou e recusaria por falta de saldo uma devolucao ja aceita.
        if ((await SaleReturn.count({ where: { id: saleReturn.id }, transaction })) > 0) {
            throw new AlreadyReceived();
        }
        const saleItems = new Map(
            (await SaleItem.findAll({ where: { saleId: sale.id }, transaction })).map((item) => [item.id, item]),
        );
        const returned = await this.returnedQuantities([...saleItems.keys()], transaction);

        let total = 0;
        for (const item of saleReturn.items) {
            const saleItem = saleItems.get(item.saleItemId);
            if (!saleItem) {
                throw new PosRecordError("A devolução traz um item que não é desta venda.");
            }
            const available = saleItem.quantity - (returned.get(item.saleItemId) ?? 0);
            if (item.quantity > available) {
                throw new PosRecordError(`De "${saleItem.productName}" dá para devolver no máximo ${available}.`);
            }
            total += cents(saleItem.unitPrice) * item.quantity;
        }
        if (total !== cents(saleReturn.totalAmount)) {
            throw new PosRecordError("O valor da devolução não bate com os preços da venda.");
        }
        const cardReversal = saleReturn.refunds.find((refund) => refund.type === RefundType.CARD_REVERSAL);
        if (cardReversal && cents(cardReversal.amount) > await this.cardAvailable(sale.id, transaction)) {
            throw new PosRecordError("O estorno no cartão passa do que foi pago no cartão.");
        }

        await SaleReturn.create(
            {
                id: saleReturn.id,
                saleId: sale.id,
                sessionId: saleReturn.sessionId,
                reason: saleReturn.reason,
                totalAmount: saleReturn.totalAmount,
                authorizedBy: saleReturn.authorizedBy,
                ...authorship(saleReturn),
            },
            { transaction },
        );
        await Refund.bulkCreate(
            saleReturn.refunds.map((refund) => ({ ...refund, saleReturnId: saleReturn.id })),
            { transaction },
        );

        // Em ordem de produto, como todo lugar que trava varios (ver checkout).
        const items = saleReturn.items
            .map((item) => ({ ...item, productId: saleItems.get(item.saleItemId)!.productId }))
            .sort((a, b) => a.productId - b.productId);
        // Um milissegundo a mais por movimentacao: a perda fica sempre depois da entrada no extrato.
        const startedAt = Date.now();
        let sequence = 0;
        const nextInstant = () => new Date(startedAt + sequence++);
        for (const { returnStockMovementId, lossStockMovementId, ...item } of items) {
            const product = await Product.findByPk(item.productId, { transaction, lock: Transaction.LOCK.UPDATE });
            if (!product) {
                throw new PosRecordError(`Produto ${item.productId} não existe na API.`);
            }
            await SaleReturnItem.create({ ...item, saleReturnId: saleReturn.id }, { transaction });
            const movement = { saleReturnId: saleReturn.id, createdBy: saleReturn.operatorId, origin: Origin.PDV };
            // Tudo o que voltou entra; a perda sai logo em seguida, e o saldo fica como estava.
            await stockMovementService.apply(
                product,
                {
                    ...movement,
                    id: returnStockMovementId,
                    type: StockMovementType.RETURN,
                    quantity: item.quantity,
                    createdAt: nextInstant(),
                },
                transaction,
            );
            if (item.destination === ReturnDestination.LOSS) {
                // So desfaz a entrada de agora: se o saldo ja era negativo (venda sem estoque),
                // volta a ser o mesmo negativo, e recusar aqui travaria a devolucao.
                await stockMovementService.apply(
                    product,
                    {
                        ...movement,
                        id: lossStockMovementId!,
                        type: StockMovementType.LOSS,
                        quantity: -item.quantity,
                        allowNegative: true,
                        createdAt: nextInstant(),
                    },
                    transaction,
                );
            }
        }
    }

    private async returnedQuantities(saleItemIds: string[], transaction: Transaction) {
        const rows = (await SaleReturnItem.findAll({
            attributes: ["saleItemId", [sequelize.fn("SUM", sequelize.col("quantidade")), "returned"]],
            where: { saleItemId: { [Op.in]: saleItemIds } },
            group: ["saleItemId"],
            raw: true,
            transaction,
        })) as unknown as { saleItemId: string; returned: string }[];
        return new Map(rows.map((row) => [row.saleItemId, Number(row.returned)]));
    }

    // Em centavos: pago no debito e no credito, menos o que ja foi estornado.
    private async cardAvailable(saleId: string, transaction: Transaction) {
        const payments = await SalePayment.findAll({
            where: { saleId, baseType: { [Op.in]: [PaymentBaseType.DEBIT, PaymentBaseType.CREDIT] } },
            transaction,
        });
        const reversals = await Refund.findAll({
            where: { type: RefundType.CARD_REVERSAL },
            include: [{ model: SaleReturn, attributes: [], where: { saleId }, required: true }],
            transaction,
        });
        const paid = payments.reduce((sum, payment) => sum + cents(payment.amount), 0);
        return paid - reversals.reduce((sum, refund) => sum + cents(refund.amount), 0);
    }
}

export default new PosSyncService();
