import { Table, Column, Model, DataType, ForeignKey, BelongsTo, CreatedAt, UpdatedAt } from 'sequelize-typescript';
import { Customer } from './Customer';

// Um dispositivo que aceitou receber avisos (ADR-0005 §2.7). Configuracao: some
// quando o usuario desativa ou quando o servico de push diz que ela nao vale mais.
@Table({ tableName: 'assinaturas_push' })
export class PushSubscription extends Model {
    @Column({ type: DataType.UUID, primaryKey: true, defaultValue: DataType.UUIDV4 })
    declare id: string;

    @ForeignKey(() => Customer)
    @Column({ type: DataType.INTEGER, allowNull: false, field: 'clienteId' })
    declare customerId: number;

    @BelongsTo(() => Customer, 'customerId')
    declare customer?: Customer;

    @Column({ type: DataType.TEXT, allowNull: false, unique: true })
    declare endpoint: string;

    @Column({ type: DataType.STRING(255), allowNull: false })
    declare p256dh: string;

    @Column({ type: DataType.STRING(255), allowNull: false })
    declare auth: string;

    @Column({ type: DataType.STRING(255), allowNull: true })
    declare userAgent: string | null;

    @CreatedAt
    declare createdAt: Date;

    @UpdatedAt
    declare updatedAt: Date;
}
