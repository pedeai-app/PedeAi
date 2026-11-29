import request from 'supertest';
import app from '../../src/app';
import { CartItem } from '../../src/models/CartItem';
import { Order } from '../../src/models/Order';
import { OrderItem } from '../../src/models/OrderItem';
import { createCartWith, createCustomer, createProduct, tokenFor } from './helpers/factories';

describe('Carrinho (com banco)', () => {

    const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

    async function cenario(stock = 5, quantity = 2) {
        const customer = await createCustomer();
        const product = await createProduct({ price: 7.99, stock });
        const cart = await createCartWith(customer, product, quantity);
        const item = (await CartItem.findOne({ where: { cartId: cart.id } }))!;
        return { customer, product, item, headers: auth(tokenFor(customer)) };
    }

    it('conta o que ja esta no carrinho ao conferir o estoque', async () => {
        const { product, item, headers } = await cenario(5, 4);

        const res = await request(app).post('/cart/add').set(headers)
            .send({ productId: product.id, quantity: 2 });

        expect(res.status).toBe(400);
        await item.reload();
        expect(item.quantity).toBe(4);
    });

    it('altera a quantidade do item', async () => {
        const { item, headers } = await cenario();

        const res = await request(app).put(`/cart/item/${item.id}`).set(headers).send({ quantity: 5 });

        expect(res.status).toBe(200);
        expect(res.body.quantity).toBe(5);
    });

    it('recusa quantidade acima do estoque', async () => {
        const { item, headers } = await cenario();

        const res = await request(app).put(`/cart/item/${item.id}`).set(headers).send({ quantity: 6 });

        expect(res.status).toBe(400);
    });

    it('deixa diminuir mesmo quando o estoque caiu abaixo do carrinho', async () => {
        const { product, item, headers } = await cenario(5, 4);
        await product.update({ stock: 1 });

        const res = await request(app).put(`/cart/item/${item.id}`).set(headers).send({ quantity: 3 });

        expect(res.status).toBe(200);
    });

    it('recusa quantidade zero', async () => {
        const { item, headers } = await cenario();

        const res = await request(app).put(`/cart/item/${item.id}`).set(headers).send({ quantity: 0 });

        expect(res.status).toBe(422);
    });

    it('nao altera o item do carrinho de outro cliente', async () => {
        const { item } = await cenario();
        const outro = await createCustomer();

        const res = await request(app).put(`/cart/item/${item.id}`)
            .set(auth(tokenFor(outro))).send({ quantity: 1 });

        expect(res.status).toBe(404);
        await item.reload();
        expect(item.quantity).toBe(2);
    });

    it('mostra o preco atual e avisa o anterior', async () => {
        const { product, headers } = await cenario();
        await product.update({ price: 8.49 });

        const res = await request(app).get('/cart').set(headers);

        expect(Number(res.body.items[0].unitPrice)).toBe(8.49);
        expect(Number(res.body.items[0].previousUnitPrice)).toBe(7.99);
    });

    it('nao manda preco anterior quando nada mudou', async () => {
        const { headers } = await cenario();

        const res = await request(app).get('/cart').set(headers);

        expect(res.body.items[0].previousUnitPrice).toBeUndefined();
    });

    it('responde a troca de quantidade com o preco atual', async () => {
        const { product, item, headers } = await cenario();
        await product.update({ price: 8.49 });

        const res = await request(app).put(`/cart/item/${item.id}`).set(headers).send({ quantity: 3 });

        expect(Number(res.body.unitPrice)).toBe(8.49);
        expect(Number(res.body.previousUnitPrice)).toBe(7.99);
    });

    it('soma quantidade enviada como texto', async () => {
        const { product, item, headers } = await cenario(50, 4);

        const res = await request(app).post('/cart/add').set(headers)
            .send({ productId: String(product.id), quantity: '2' });

        expect(res.status).toBe(201);
        await item.reload();
        expect(item.quantity).toBe(6);
    });

    it('fecha o pedido com o preco atual', async () => {
        const { product, headers } = await cenario();
        await product.update({ price: 8.49 });

        const res = await request(app).post('/orders/checkout').set(headers).send({});

        expect(res.status).toBe(201);
        const order = await Order.findByPk(res.body.id);
        const item = await OrderItem.findOne({ where: { orderId: res.body.id } });
        expect(Number(order!.totalAmount)).toBe(16.98);
        expect(Number(item!.unitPrice)).toBe(8.49);
    });
});
