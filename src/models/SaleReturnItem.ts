import { Table, Column, Model, DataType, ForeignKey } from 'sequelize-typescript';
import { Product } from './Product';
import { SaleItem } from './SaleItem';
import { SaleReturn } from './SaleReturn';
import { ReturnDestination } from '../enum/SaleReturn';

// Quanto de um item da venda voltou, e para onde.
@Table({ tableName: 'itens_devolucao', timestamps: false })
export class SaleReturnItem extends Model {

    @Column({ type: DataType.UUID, primaryKey: true })
    declare id: string;

    @ForeignKey(() => SaleReturn)
    @Column({ type: DataType.UUID, allowNull: false, field: 'devolucaoId' })
    declare saleReturnId: string;

    @ForeignKey(() => SaleItem)
    @Column({ type: DataType.UUID, allowNull: false, field: 'itemVendaId' })
    declare saleItemId: string;

    @ForeignKey(() => Product)
    @Column({ type: DataType.INTEGER, allowNull: false, field: 'produtoId' })
    declare productId: number;

    @Column({ type: DataType.INTEGER, allowNull: false, field: 'quantidade' })
    declare quantity: number;

    @Column({ type: DataType.ENUM(...Object.values(ReturnDestination)), allowNull: false, field: 'destino' })
    declare destination: ReturnDestination;
}
