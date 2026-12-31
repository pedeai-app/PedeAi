import { Table, Column, Model, DataType, ForeignKey, HasMany } from 'sequelize-typescript';
import { CashSession } from './CashSession';
import { Customer } from './Customer';
import { Refund } from './Refund';
import { Sale } from './Sale';
import { SaleReturnItem } from './SaleReturnItem';
import { Origin } from '../enum/Origin';

// Devolucao de venda do balcao, vinda do PDV. So INSERT: a venda nunca muda, e o status
// dela (parcialmente devolvida, cancelada) e calculado daqui.
@Table({ tableName: 'devolucoes', updatedAt: false, createdAt: 'receivedAt' })
export class SaleReturn extends Model {

    @Column({ type: DataType.UUID, primaryKey: true })
    declare id: string;

    @ForeignKey(() => Sale)
    @Column({ type: DataType.UUID, allowNull: false, field: 'vendaId' })
    declare saleId: string;

    // O caixa em que a devolucao aconteceu, de onde sai o dinheiro; pode nao ser o da venda.
    @ForeignKey(() => CashSession)
    @Column({ type: DataType.UUID, allowNull: false, field: 'sessaoId' })
    declare sessionId: string;

    @Column({ type: DataType.STRING(500), allowNull: false, field: 'motivo' })
    declare reason: string;

    @Column({ type: DataType.DECIMAL(12, 2), allowNull: false, field: 'valorTotal' })
    declare totalAmount: string;

    // Quem tinha a permissao: o proprio operador ou o administrador que digitou o PIN.
    @ForeignKey(() => Customer)
    @Column({ type: DataType.INTEGER, allowNull: false, field: 'autorizadoPor' })
    declare authorizedBy: number;

    // Quem pediu, no balcao.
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

    @HasMany(() => SaleReturnItem, { foreignKey: 'saleReturnId', as: 'items' })
    declare items?: SaleReturnItem[];

    @HasMany(() => Refund, { foreignKey: 'saleReturnId', as: 'refunds' })
    declare refunds?: Refund[];
}
