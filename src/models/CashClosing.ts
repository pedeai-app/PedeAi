import { Table, Column, Model, DataType, ForeignKey } from 'sequelize-typescript';
import { Customer } from './Customer';
import { CashSession } from './CashSession';
import { Origin } from '../enum/Origin';

// Fechamento do caixa: registro novo que aponta a sessao, uma vez so. So INSERT.
@Table({ tableName: 'fechamentos_caixa', updatedAt: false, createdAt: 'receivedAt' })
export class CashClosing extends Model {

    @Column({ type: DataType.UUID, primaryKey: true })
    declare id: string;

    @ForeignKey(() => CashSession)
    @Column({ type: DataType.UUID, allowNull: false, field: 'sessaoId' })
    declare sessionId: string;

    @Column({ type: DataType.DECIMAL(12, 2), allowNull: false, field: 'valorContado' })
    declare countedAmount: string;

    @Column({ type: DataType.DECIMAL(12, 2), allowNull: false, field: 'valorEsperado' })
    declare expectedAmount: string;

    @Column({ type: DataType.DECIMAL(12, 2), allowNull: false, field: 'diferenca' })
    declare difference: string;

    @Column({ type: DataType.STRING(500), allowNull: true, field: 'motivoDiferenca' })
    declare differenceReason: string | null;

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
