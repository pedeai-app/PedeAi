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
import { PaymentBaseType } from '../enum/PaymentMethod';
import { PaymentMethod } from './PaymentMethod';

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

    // Forma de pagamento escolhida no site (issue #89). Nome e tipo sao copiados no
    // fechamento: renomear a forma depois nao muda o pedido. Nulos em pedido antigo.
    @ForeignKey(() => PaymentMethod)
    @Column({ type: DataType.UUID, allowNull: true, field: 'formaPagamentoId' })
    declare paymentMethodId: string | null;

    @BelongsTo(() => PaymentMethod)
    declare paymentMethod?: PaymentMethod;

    @Column({ type: DataType.STRING(60), allowNull: true, field: 'nomeFormaPagamento' })
    declare paymentMethodName: string | null;

    @Column({
        type: DataType.ENUM(...Object.values(PaymentBaseType)),
        allowNull: true,
        field: 'tipoFormaPagamento',
    })
    declare paymentBaseType: PaymentBaseType | null;

    // Troco para quanto, so em dinheiro. Nulo = nao precisa de troco.
    @Column({ type: DataType.DECIMAL(10, 2), allowNull: true, field: 'trocoPara' })
    declare changeFor: number | null;

    @HasMany(() => OrderItem)
    declare items: OrderItem[];

    // Linha do tempo (ADR-0005). Carregada so no detalhe do pedido.
    @HasMany(() => OrderStatusChange, { as: 'history' })
    declare history?: OrderStatusChange[];
}
