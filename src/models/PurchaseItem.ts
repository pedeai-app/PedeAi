import { Table, Column, Model, DataType, ForeignKey, BelongsTo } from 'sequelize-typescript';
import { Product } from './Product';
import { Purchase } from './Purchase';

// Item da compra, com o custo medio do produto antes e depois dela, para quem
// confere a conta. Valores DECIMAL voltam do pg como string.
@Table({ tableName: 'itens_compra', timestamps: false })
export class PurchaseItem extends Model {

    @Column({ type: DataType.UUID, defaultValue: DataType.UUIDV4, primaryKey: true })
    declare id: string;

    @ForeignKey(() => Purchase)
    @Column({ type: DataType.UUID, allowNull: false, field: 'compraId' })
    declare purchaseId: string;

    @ForeignKey(() => Product)
    @Column({ type: DataType.INTEGER, allowNull: false, field: 'produtoId' })
    declare productId: number;

    @BelongsTo(() => Product, { foreignKey: 'productId', constraints: false })
    declare product?: Product;

    @Column({ type: DataType.INTEGER, allowNull: false, field: 'quantidade' })
    declare quantity: number;

    @Column({ type: DataType.DECIMAL(10, 2), allowNull: false, field: 'custoUnitario' })
    declare unitCost: string;

    @Column({ type: DataType.DECIMAL(10, 2), allowNull: true, field: 'custoMedioAnterior' })
    declare previousAverageCost: string | null;

    @Column({ type: DataType.DECIMAL(10, 2), allowNull: false, field: 'custoMedioNovo' })
    declare newAverageCost: string;
}
