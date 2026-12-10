import { Table, Column, Model, DataType, CreatedAt, UpdatedAt } from 'sequelize-typescript';

// Um turno do horario de funcionamento. O dia e o da abertura; fechar antes de
// abrir e passar da meia-noite. Configuracao da loja, nasce so na API.
@Table({ tableName: 'horarios_funcionamento' })
export class StoreShift extends Model {

    @Column({ type: DataType.INTEGER, autoIncrement: true, primaryKey: true })
    declare id: number;

    // 0 = domingo ... 6 = sabado.
    @Column({ type: DataType.SMALLINT, allowNull: false, field: 'diaSemana' })
    declare weekday: number;

    // TIME volta como 'HH:MM:SS'; a API fala HH:MM.
    @Column({
        type: DataType.TIME,
        allowNull: false,
        field: 'abreAs',
        get(this: StoreShift) {
            return String(this.getDataValue('opensAt')).slice(0, 5);
        },
    })
    declare opensAt: string;

    @Column({
        type: DataType.TIME,
        allowNull: false,
        field: 'fechaAs',
        get(this: StoreShift) {
            return String(this.getDataValue('closesAt')).slice(0, 5);
        },
    })
    declare closesAt: string;

    @CreatedAt
    @Column({ field: 'criadoEm' })
    declare createdAt: Date;

    @UpdatedAt
    @Column({ field: 'atualizadoEm' })
    declare updatedAt: Date;
}
