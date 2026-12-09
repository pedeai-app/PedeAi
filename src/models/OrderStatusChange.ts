import { Table, Column, Model, DataType, ForeignKey, BelongsTo, CreatedAt } from 'sequelize-typescript';
import { Customer } from './Customer';
import { Order } from './Order';
import { OrderStatus } from '../enum/OrderStatus';
import { CancellationReason } from '../enum/CancellationReason';
import { Origin } from '../enum/Origin';

// Cada mudanca de status do pedido (ADR-0005 §2.2). Movimentacao: so INSERT, nunca
// alterada nem apagada. O status atual fica em pedidos.status; aqui fica o quando,
// o porque e o quem, que a linha do tempo do cliente e do painel mostram.
@Table({ tableName: 'historico_pedido', updatedAt: false })
export class OrderStatusChange extends Model {

    @Column({ type: DataType.UUID, defaultValue: DataType.UUIDV4, primaryKey: true })
    declare id: string;

    @ForeignKey(() => Order)
    @Column({ type: DataType.INTEGER, allowNull: false, field: 'pedidoId' })
    declare orderId: number;

    // Nulo no registro de criacao do pedido.
    @Column({ type: DataType.ENUM(...Object.values(OrderStatus)), allowNull: true, field: 'statusAnterior' })
    declare fromStatus: OrderStatus | null;

    @Column({ type: DataType.ENUM(...Object.values(OrderStatus)), allowNull: false, field: 'statusNovo' })
    declare toStatus: OrderStatus;

    // Obrigatorio quando toStatus e CANCELLED.
    @Column({ type: DataType.ENUM(...Object.values(CancellationReason)), allowNull: true, field: 'motivo' })
    declare reason: CancellationReason | null;

    // Mostrada ao cliente.
    @Column({ type: DataType.STRING(500), allowNull: true, field: 'observacao' })
    declare note: string | null;

    // Quem mudou; nulo nos registros criados pela migration para pedidos antigos.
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
