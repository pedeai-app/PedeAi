import { ForeignKeyConstraintError, ModelStatic, Transaction, UniqueConstraintError } from "sequelize";
import { sequelize } from "../../config/database";
import { CashClosing } from "../../models/CashClosing";
import { CashMovement } from "../../models/CashMovement";
import { CashSession } from "../../models/CashSession";
import { Product } from "../../models/Product";
import { Sale } from "../../models/Sale";
import { SaleItem } from "../../models/SaleItem";
import { SalePayment } from "../../models/SalePayment";
import { Origin } from "../../enum/Origin";
import { StockMovementType } from "../../enum/StockMovementType";
import stockMovementService, { StockMovementError } from "../stockMovementService";
import {
    PosRecordError,
    PosRecordType,
    SaleRecord,
    readCashClosing,
    readCashMovement,
    readCashSession,
    readSale,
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

const MISSING_REFERENCE = "O registro aponta para um caixa, operador, produto ou forma de pagamento que não existe na API.";

const MODELS: Record<PosRecordType, ModelStatic<CashSession | CashMovement | CashClosing | Sale>> = {
    [PosRecordType.CASH_SESSION]: CashSession,
    [PosRecordType.CASH_MOVEMENT]: CashMovement,
    [PosRecordType.SALE]: Sale,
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
}

export default new PosSyncService();
