import { Table, Column, Model, ForeignKey, BelongsTo, DataType } from 'sequelize-typescript';

import { Order } from './Order';
import { Product } from './Product';


// O custo nao sai para o cliente: o defaultScope o esconde, inclusive quando o item
// vem num include do pedido. O relatorio le direto do banco.
@Table({
    tableName: 'itens_pedido',
    defaultScope: { attributes: { exclude: ['unitCost'] } },
    scopes: { withCost: {} },
})

export class OrderItem extends Model {

    @ForeignKey(() => Order)
    @Column({
        type: DataType.INTEGER,
        allowNull: false,
        field: 'pedidoId',
    })
    declare orderId: number;

    @ForeignKey(() => Product)
    @Column({
        type: DataType.INTEGER,
        allowNull: false,
        field: 'produtoId',
    })
    declare productId: number;

    @Column({
        type: DataType.INTEGER,
        allowNull: false,
        field: 'quantidade',
    })
    declare quantity: number;

    @Column({
        type: DataType.DECIMAL(10, 2),
        allowNull: false,
        field: 'precoUnitario',
    })
    declare unitPrice: number;

    // Custo medio do produto no fechamento do pedido; nulo se ele ainda nao tinha custo.
    @Column({
        type: DataType.DECIMAL(10, 2),
        allowNull: true,
        field: 'custoUnitario',
    })
    declare unitCost: string | null;

    @BelongsTo(() => Order)
    declare order: Order;

    @BelongsTo(() => Product)
    declare product: Product;
}