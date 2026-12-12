import { Table, Column, Model, DataType, ForeignKey, BelongsTo, HasMany, CreatedAt } from 'sequelize-typescript';
import { Customer } from './Customer';
import { PurchaseItem } from './PurchaseItem';
import { Origin } from '../enum/Origin';

// Compra de mercadoria (PedeAi#83). Movimentacao: so INSERT; correcao e um ajuste
// de estoque, nunca a edicao da compra.
@Table({ tableName: 'compras', updatedAt: false })
export class Purchase extends Model {

    @Column({ type: DataType.UUID, defaultValue: DataType.UUIDV4, primaryKey: true })
    declare id: string;

    @Column({ type: DataType.STRING(150), allowNull: true, field: 'fornecedor' })
    declare supplier: string | null;

    @Column({ type: DataType.STRING(60), allowNull: true, field: 'numeroNota' })
    declare invoiceNumber: string | null;

    @Column({ type: DataType.STRING(500), allowNull: true, field: 'observacao' })
    declare note: string | null;

    // YYYY-MM-DD, dia da compra no calendario da loja.
    @Column({ type: DataType.DATEONLY, allowNull: false, field: 'dataCompra' })
    declare purchasedAt: string;

    // Soma dos itens no lancamento. DECIMAL volta do pg como string.
    @Column({ type: DataType.DECIMAL(12, 2), allowNull: false, field: 'valorTotal' })
    declare totalAmount: string;

    @ForeignKey(() => Customer)
    @Column({ type: DataType.INTEGER, allowNull: true, field: 'criadoPor' })
    declare createdBy: number | null;

    @BelongsTo(() => Customer, { foreignKey: 'createdBy', as: 'author', constraints: false })
    declare author?: Customer | null;

    @Column({ type: DataType.ENUM(...Object.values(Origin)), allowNull: false, field: 'origem' })
    declare origin: Origin;

    @HasMany(() => PurchaseItem, { foreignKey: 'purchaseId', as: 'items' })
    declare items?: PurchaseItem[];

    @CreatedAt
    @Column({ field: 'criadoEm' })
    declare createdAt: Date;
}
