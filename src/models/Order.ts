import { 
    Table, 
    Column,
    Model,
    DataType,
    ForeignKey,
    BelongsTo,
    HasMany,
    Default

} from 'sequelize-typescript';
import { Customer } from './Customer';
import { OrderItem } from './OrderItem';
import { OrderStatusChange } from './OrderStatusChange';
import { OrderStatus } from '../enum/OrderStatus';
import { DeliveryType } from '../enum/DeliveryType';

@Table({
    tableName: 'pedidos',
})
export class Order extends Model {

    @ForeignKey(() => Customer)
    @Column({
    type: DataType.INTEGER,
    allowNull: false,
    field: 'clienteId',
})
    declare customerId: number;

    @BelongsTo(() => Customer)
    declare customer: Customer;

    @Column({
        type: DataType.STRING(150),
        allowNull: false,
        field: 'nomeCliente',
    })
    declare customerName: string;

    @Column({
        type: DataType.STRING,
        allowNull: false,
        field: 'enderecoEntrega',
    })
    declare deliveryAddress: string;

    // CPF na nota daquela venda. Opcional e por order: nao e o CPF do cadastro.
    @Column({
        type: DataType.STRING(11),
        allowNull: true,
        field: 'cpfNota',
    })
    declare invoiceCpf: string | null;

    @Column({
        type: DataType.ENUM(
            'PENDING', 
            'CONFIRMED', 
            'PREPARING', 
            'OUT_FOR_DELIVERY', 
            'DELIVERED', 
            'CANCELLED'),
        allowNull: false,
    })
    declare status: OrderStatus;

    @Column({
        type: DataType.DECIMAL(10, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'valorTotal',
    })
    declare totalAmount: number;

    @Column({
        type: DataType.ENUM(...Object.values(DeliveryType)),
        allowNull: false,
        defaultValue: DeliveryType.DELIVERY,
        field: 'tipoEntrega',
    })
    declare deliveryType: DeliveryType;

    // Nulo em pedido anterior a entrega no checkout.
    @Column({
        type: DataType.DECIMAL(10, 2),
        allowNull: true,
        field: 'subtotalProdutos',
    })
    declare productsSubtotal: number | null;

    // Nulo = a combinar com a loja; zero = gratis ou retirada.
    @Column({
        type: DataType.DECIMAL(10, 2),
        allowNull: true,
        field: 'taxaEntrega',
    })
    declare deliveryFee: number | null;

    @HasMany(() => OrderItem)
    declare items: OrderItem[];

    // Linha do tempo (ADR-0005). Carregada so no detalhe do pedido.
    @HasMany(() => OrderStatusChange, { as: 'history' })
    declare history?: OrderStatusChange[];
}
