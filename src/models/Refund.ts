import { Table, Column, Model, DataType, ForeignKey, BelongsTo } from 'sequelize-typescript';
import { SaleReturn } from './SaleReturn';
import { RefundType } from '../enum/SaleReturn';

// Como o cliente recebeu de volta. Nome, contato e chave so no Pix.
@Table({ tableName: 'reembolsos_devolucao', timestamps: false })
export class Refund extends Model {

    @Column({ type: DataType.UUID, primaryKey: true })
    declare id: string;

    @ForeignKey(() => SaleReturn)
    @Column({ type: DataType.UUID, allowNull: false, field: 'devolucaoId' })
    declare saleReturnId: string;

    @BelongsTo(() => SaleReturn, { foreignKey: 'saleReturnId', constraints: false })
    declare saleReturn?: SaleReturn;

    @Column({ type: DataType.ENUM(...Object.values(RefundType)), allowNull: false, field: 'tipo' })
    declare type: RefundType;

    @Column({ type: DataType.DECIMAL(12, 2), allowNull: false, field: 'valor' })
    declare amount: string;

    @Column({ type: DataType.STRING(120), allowNull: true, field: 'nomeCliente' })
    declare customerName: string | null;

    @Column({ type: DataType.STRING(60), allowNull: true, field: 'contatoCliente' })
    declare customerContact: string | null;

    @Column({ type: DataType.STRING(140), allowNull: true, field: 'chavePix' })
    declare pixKey: string | null;
}
