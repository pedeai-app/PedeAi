import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Cart } from '../../../src/models/Cart';
import { Customer } from '../../../src/models/Customer';
import { CartItem } from '../../../src/models/CartItem';
import { Product } from '../../../src/models/Product';
import { Order } from '../../../src/models/Order';
import { OrderItem } from '../../../src/models/OrderItem';
import { Role } from '../../../src/enum/Role';
import { OrderStatus } from '../../../src/enum/OrderStatus';

// Fabricas de dados para os testes. Existem para que montar o cenario de um
// teste custe uma linha: sem elas, testar "finalizar pedido" exige vinte linhas
// de preparacao e o segundo teste nunca e escrito.

let sequencia = 0;

// Email/CPF unicos por chamada. As tabelas sao truncadas entre os testes, mas
// dentro de um mesmo teste duas fabricas seguidas colidiriam nos indices unicos.
function proximo(): number {
    sequencia += 1;
    return sequencia;
}

export const DEFAULT_PASSWORD = 'senha123';

export async function createCustomer(data: Partial<Customer> = {}): Promise<Customer> {
    const n = proximo();

    return Customer.create({
        name: `Cliente ${n}`,
        cpf: null,
        phone: '41999999999',
        address: `Rua Teste, ${n}`,
        email: `cliente${n}@teste.com`,
        password: await bcrypt.hash(DEFAULT_PASSWORD, 10),
        role: Role.CUSTOMER,
        ...data,
    });
}

export function createAdmin(data: Partial<Customer> = {}): Promise<Customer> {
    return createCustomer({ role: Role.ADMIN, ...data });
}

export function createCashier(data: Partial<Customer> = {}): Promise<Customer> {
    return createCustomer({ role: Role.CASHIER, ...data });
}

export async function createProduct(data: Partial<Product> = {}): Promise<Product> {
    const n = proximo();

    return Product.create({
        name: `Produto ${n}`,
        price: 25.9,
        stock: 10,
        active: true,
        ...data,
    });
}

// Carrinho ja com um item, que e o estado exigido para finalizar um pedido.
export async function createCartWith(
    customer: Customer,
    product: Product,
    quantity = 1,
): Promise<Cart> {
    const cart = await Cart.create({ customerId: customer.id });

    await CartItem.create({
        cartId: cart.id,
        productId: product.id,
        quantity,
        unitPrice: product.price,
    });

    return cart;
}

export interface OrderLine {
    product: Product;
    quantity: number;
    // Preco gravado no item; sem ele, o preco atual do produto.
    unitPrice?: number;
    // Custo gravado no item (margem do painel); sem ele, sem custo.
    unitCost?: number | null;
}

interface OrderOptions {
    status?: OrderStatus;
    createdAt?: Date;
    // Nulo = a combinar. `undefined` = sem frete (0).
    deliveryFee?: number | null;
    // Pedido de antes da entrega no checkout: sem subtotal nem frete gravados.
    legacy?: boolean;
}

// Pedido ja fechado, direto no banco, com data e status escolhidos. O checkout
// de verdade tem teste proprio; aqui o que importa e o cenario dos relatorios.
export async function createOrder(
    customer: Customer,
    lines: OrderLine[],
    { status = OrderStatus.PENDING, createdAt, deliveryFee = 0, legacy = false }: OrderOptions = {},
): Promise<Order> {
    const subtotal = Math.round(
        lines.reduce((sum, line) => sum + (line.unitPrice ?? Number(line.product.price)) * line.quantity * 100, 0),
    ) / 100;

    const order = await Order.create({
        customerId: customer.id,
        customerName: customer.name,
        deliveryAddress: customer.address,
        status,
        productsSubtotal: legacy ? null : subtotal,
        deliveryFee: legacy ? null : deliveryFee,
        totalAmount: Math.round((subtotal + (legacy ? 0 : deliveryFee ?? 0)) * 100) / 100,
        ...(createdAt ? { createdAt } : {}),
    });

    for (const line of lines) {
        await OrderItem.create({
            orderId: order.id,
            productId: line.product.id,
            quantity: line.quantity,
            unitPrice: line.unitPrice ?? line.product.price,
            unitCost: line.unitCost ?? null,
        });
    }

    return order;
}

export function tokenFor(customer: Customer): string {
    return jwt.sign({ id: customer.id, role: customer.role }, process.env.JWT_SECRET as string);
}
