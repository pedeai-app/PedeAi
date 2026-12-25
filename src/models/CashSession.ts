import { Table, Column, Model, DataType, ForeignKey } from 'sequelize-typescript';
import { Customer } from './Customer';
import { Origin } from '../enum/Origin';

// Caixa aberto no PDV (PedeAi#91). Movimentacao: so INSERT, com o UUID do PDV.
// DECIMAL volta do pg como string.
@Table({ tableName: 'sessoes_caixa', updatedAt: false, createdAt: 'receivedAt' })
export class CashSession extends Model {

    @Column({ type: DataType.UUID, primaryKey: true })
    declare id: string;

    @Column({ type: DataType.DECIMAL(12, 2), allowNull: false, field: 'fundoTroco' })
    declare openingFloat: string;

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
