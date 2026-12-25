import { Table, Column, Model, DataType, ForeignKey } from 'sequelize-typescript';
import { Customer } from './Customer';
import { CashSession } from './CashSession';
import { CashMovementType } from '../enum/CashMovementType';
import { Origin } from '../enum/Origin';

// Sangria ou suprimento do PDV. So INSERT.
@Table({ tableName: 'movimentacoes_caixa', updatedAt: false, createdAt: 'receivedAt' })
export class CashMovement extends Model {

    @Column({ type: DataType.UUID, primaryKey: true })
    declare id: string;

    @ForeignKey(() => CashSession)
    @Column({ type: DataType.UUID, allowNull: false, field: 'sessaoId' })
    declare sessionId: string;

    @Column({ type: DataType.ENUM(...Object.values(CashMovementType)), allowNull: false, field: 'tipo' })
    declare type: CashMovementType;

    @Column({ type: DataType.DECIMAL(12, 2), allowNull: false, field: 'valor' })
    declare amount: string;

    @Column({ type: DataType.STRING(500), allowNull: false, field: 'motivo' })
    declare reason: string;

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
}
