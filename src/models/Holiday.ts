import { Table, Column, Model, DataType, ForeignKey, CreatedAt, UpdatedAt } from 'sequelize-typescript';
import { Customer } from './Customer';
import { Origin } from '../enum/Origin';

// Dia sem expediente bancario, para contar prazo de recebimento em dias uteis.
// Nasce na API e no PDV: id UUID gerado na origem. Uma data so aparece uma vez.
@Table({ tableName: 'feriados' })
export class Holiday extends Model {

    @Column({ type: DataType.UUID, defaultValue: DataType.UUIDV4, primaryKey: true })
    declare id: string;

    // DATEONLY: volta como 'AAAA-MM-DD', sem fuso para deslocar o dia.
    @Column({ type: DataType.DATEONLY, allowNull: false, unique: true, field: 'data' })
    declare date: string;

    @Column({ type: DataType.STRING(100), allowNull: false, field: 'descricao' })
    declare description: string;

    @ForeignKey(() => Customer)
    @Column({ type: DataType.INTEGER, allowNull: true, field: 'criadoPor' })
    declare createdBy: number | null;

    @Column({ type: DataType.ENUM(...Object.values(Origin)), allowNull: false, field: 'origem' })
    declare origin: Origin;

    @CreatedAt
    @Column({ field: 'criadoEm' })
    declare createdAt: Date;

    @UpdatedAt
    @Column({ field: 'atualizadoEm' })
    declare updatedAt: Date;
}
