import { Table, Column, Model, DataType, ForeignKey, BelongsTo, CreatedAt } from 'sequelize-typescript';
import { Customer } from './Customer';
import { Order } from './Order';
import { Product } from './Product';
import { Purchase } from './Purchase';
import { Sale } from './Sale';
import { SaleReturn } from './SaleReturn';
import { Origin } from '../enum/Origin';
import { StockMovementType } from '../enum/StockMovementType';

// Cada mudanca de estoque (PedeAi#82). Movimentacao: so INSERT, nunca alterada nem
// apagada; correcao e um ajuste novo. O saldo atual fica em produtos.estoque, e
// cada linha guarda o saldo depois dela, para o extrato fechar sem recalcular.
@Table({ tableName: 'movimentacoes_estoque', updatedAt: false })
export class StockMovement extends Model {

    @Column({ type: DataType.UUID, defaultValue: DataType.UUIDV4, primaryKey: true })
    declare id: string;

    @ForeignKey(() => Product)
    @Column({ type: DataType.INTEGER, allowNull: false, field: 'produtoId' })
    declare productId: number;

    @BelongsTo(() => Product, { foreignKey: 'productId', constraints: false })
    declare product?: Product;

    @Column({ type: DataType.ENUM(...Object.values(StockMovementType)), allowNull: false, field: 'tipo' })
    declare type: StockMovementType;

    // Com sinal: entrada positiva, saida negativa. Nunca zero.
    @Column({ type: DataType.INTEGER, allowNull: false, field: 'quantidade' })
    declare quantity: number;

    @Column({ type: DataType.INTEGER, allowNull: false, field: 'saldoApos' })
    declare balanceAfter: number;

    @ForeignKey(() => Order)
    @Column({ type: DataType.INTEGER, allowNull: true, field: 'pedidoId' })
    declare orderId: number | null;

    @ForeignKey(() => Purchase)
    @Column({ type: DataType.UUID, allowNull: true, field: 'compraId' })
    declare purchaseId: string | null;

    @ForeignKey(() => Sale)
    @Column({ type: DataType.UUID, allowNull: true, field: 'vendaId' })
    declare saleId: string | null;

    // Na entrada RETURN e na saida LOSS da devolucao do balcao.
    @ForeignKey(() => SaleReturn)
    @Column({ type: DataType.UUID, allowNull: true, field: 'devolucaoId' })
    declare saleReturnId: string | null;

    // Obrigatorio no ajuste manual.
    @Column({ type: DataType.STRING(500), allowNull: true, field: 'motivo' })
    declare reason: string | null;

    // Quem fez; nulo na importacao do PDV e no saldo criado pela migration.
    @ForeignKey(() => Customer)
    @Column({ type: DataType.INTEGER, allowNull: true, field: 'criadoPor' })
    declare createdBy: number | null;

    @BelongsTo(() => Customer, { foreignKey: 'createdBy', as: 'author', constraints: false })
    declare author?: Customer | null;

    @Column({ type: DataType.ENUM(...Object.values(Origin)), allowNull: false, field: 'origem' })
    declare origin: Origin;

    @CreatedAt
    @Column({ field: 'criadoEm' })
    declare createdAt: Date;
}
