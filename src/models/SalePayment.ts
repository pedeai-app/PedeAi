import { Table, Column, Model, DataType, ForeignKey } from 'sequelize-typescript';
import { PaymentMethod } from './PaymentMethod';
import { Sale } from './Sale';
import { PaymentBaseType } from '../enum/PaymentMethod';

// amount e quanto a forma cobre da venda; recebido e troco so diferem no dinheiro.
// Nome, tipo e taxa sao os do momento da venda.
@Table({ tableName: 'pagamentos_venda', timestamps: false })
export class SalePayment extends Model {

    @Column({ type: DataType.UUID, primaryKey: true })
    declare id: string;

    @ForeignKey(() => Sale)
    @Column({ type: DataType.UUID, allowNull: false, field: 'vendaId' })
    declare saleId: string;

    @ForeignKey(() => PaymentMethod)
    @Column({ type: DataType.UUID, allowNull: false, field: 'formaPagamentoId' })
    declare paymentMethodId: string;

    @Column({ type: DataType.STRING(60), allowNull: false, field: 'nomeForma' })
    declare methodName: string;

    @Column({ type: DataType.ENUM(...Object.values(PaymentBaseType)), allowNull: false, field: 'tipoBase' })
    declare baseType: PaymentBaseType;

    @Column({ type: DataType.DECIMAL(5, 2), allowNull: false, field: 'taxaPercentual' })
    declare feePercentage: string;

    @Column({ type: DataType.DECIMAL(12, 2), allowNull: false, field: 'valor' })
    declare amount: string;

    @Column({ type: DataType.DECIMAL(12, 2), allowNull: false, field: 'valorRecebido' })
    declare receivedAmount: string;

    @Column({ type: DataType.DECIMAL(12, 2), allowNull: false, field: 'troco' })
    declare changeAmount: string;
}
