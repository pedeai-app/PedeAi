import { Table, Column, Model, DataType, ForeignKey, HasMany } from 'sequelize-typescript';
import { Customer } from './Customer';
import { CashSession } from './CashSession';
import { SaleItem } from './SaleItem';
import { SalePayment } from './SalePayment';
import { Origin } from '../enum/Origin';

// Venda de balcao do PDV. So INSERT: correcao e devolucao.
@Table({ tableName: 'vendas', updatedAt: false, createdAt: 'receivedAt' })
export class Sale extends Model {

    @Column({ type: DataType.UUID, primaryKey: true })
    declare id: string;

    @ForeignKey(() => CashSession)
    @Column({ type: DataType.UUID, allowNull: false, field: 'sessaoId' })
    declare sessionId: string;

    @Column({ type: DataType.DECIMAL(12, 2), allowNull: false, field: 'valorTotal' })
    declare totalAmount: string;

    // Quem fez no balcao.
    @ForeignKey(() => Customer)
    @Column({ type: DataType.INTEGER, allowNull: false, field: 'criadoPor' })
    declare createdBy: number;

    @Column({ type: DataType.ENUM(...Object.values(Origin)), allowNull: false, field: 'origem' })
    declare origin: Origin;

    // Hora do balcao, vinda do PDV.
    @Column({ type: DataType.DATE, allowNull: false, field: 'criadoEm' })
    declare occurredAt: Date;

    // Hora em que chegou na API.
    @Column({ type: DataType.DATE, allowNull: false, field: 'recebidoEm' })
    declare receivedAt: Date;

    @HasMany(() => SaleItem, { foreignKey: 'saleId', as: 'items' })
    declare items?: SaleItem[];

    @HasMany(() => SalePayment, { foreignKey: 'saleId', as: 'payments' })
    declare payments?: SalePayment[];
}
