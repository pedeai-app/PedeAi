import { Table, Column, Model, DataType, ForeignKey } from 'sequelize-typescript';
import { Product } from './Product';
import { Sale } from './Sale';

// Nome, preco e custo sao os do momento da venda no balcao.
@Table({ tableName: 'itens_venda', timestamps: false })
export class SaleItem extends Model {

    @Column({ type: DataType.UUID, primaryKey: true })
    declare id: string;

    @ForeignKey(() => Sale)
    @Column({ type: DataType.UUID, allowNull: false, field: 'vendaId' })
    declare saleId: string;

    @ForeignKey(() => Product)
    @Column({ type: DataType.INTEGER, allowNull: false, field: 'produtoId' })
    declare productId: number;

    @Column({ type: DataType.STRING, allowNull: false, field: 'nomeProduto' })
    declare productName: string;

    @Column({ type: DataType.INTEGER, allowNull: false, field: 'quantidade' })
    declare quantity: number;

    @Column({ type: DataType.DECIMAL(10, 2), allowNull: false, field: 'precoUnitario' })
    declare unitPrice: string;

    @Column({ type: DataType.DECIMAL(10, 2), allowNull: true, field: 'custoUnitario' })
    declare unitCost: string | null;
}
