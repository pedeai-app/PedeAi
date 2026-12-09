import request from 'supertest';
import app from '../../src/app';
import { Customer } from '../../src/models/Customer';
import { Order } from '../../src/models/Order';
import { OrderStatusChange } from '../../src/models/OrderStatusChange';
import { AuditLog } from '../../src/models/AuditLog';
import { Product } from '../../src/models/Product';
import { createAdmin, createCartWith, createCustomer, createProduct, tokenFor } from './helpers/factories';

const auth = (customer: Customer) => ({ Authorization: `Bearer ${tokenFor(customer)}` });

async function placeOrder(customer?: Customer, product?: Product) {
    const owner = customer ?? await createCustomer();
    const item = product ?? await createProduct({ stock: 10 });
    await createCartWith(owner, item, 2);
    const res = await request(app).post('/orders/checkout').set(auth(owner)).send({});
    expect(res.status).toBe(201);
    return { customer: owner, product: item, id: res.body.id as number };
}

const getMine = (who: Customer, id: number | string) => request(app).get(`/orders/my-orders/${id}`).set(auth(who));
const cancelMine = (who: Customer, id: number | string, body: object = {}) =>
    request(app).post(`/orders/my-orders/${id}/cancel`).set(auth(who)).send(body);
const stockOf = async (product: Product) => (await Product.findByPk(product.id))!.stock;

describe('GET /orders/my-orders/:orderId', () => {

    it('o dono ve o pedido com itens e a linha do tempo, sem nome de operador', async () => {
        const admin = await createAdmin({ name: 'Ana Operadora' });
        const { customer, id } = await placeOrder();
        await request(app).post(`/orders/${id}/accept`).set(auth(admin));

        const res = await getMine(customer, id);

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ id, status: 'CONFIRMED' });
        expect(res.body.items).toHaveLength(1);
        expect(res.body.history.map((h: { toStatus: string; actor: string }) => [h.toStatus, h.actor])).toEqual([
            ['PENDING', 'CUSTOMER'],
            ['CONFIRMED', 'STORE'],
        ]);
        expect(JSON.stringify(res.body)).not.toContain('Ana Operadora');
        expect(res.body.history[1]).not.toHaveProperty('createdBy');
        expect(res.body.history[1]).not.toHaveProperty('author');
    });

    it('registro antigo sem autor: a criacao e do cliente, o resto da loja', async () => {
        const { customer, id } = await placeOrder();
        await OrderStatusChange.update({ createdBy: null }, { where: { orderId: id } });
        await OrderStatusChange.create({
            orderId: id, fromStatus: 'PENDING', toStatus: 'CONFIRMED', origin: 'API', createdBy: null,
        });

        const res = await getMine(customer, id);

        expect(res.body.history.map((h: { actor: string }) => h.actor)).toEqual(['CUSTOMER', 'STORE']);
    });

    it('atendente com pedido na propria conta: o que ele faz pelo painel e da loja', async () => {
        const admin = await createAdmin();
        const { id } = await placeOrder(admin);
        await request(app).post(`/orders/${id}/accept`).set(auth(admin));
        await request(app).patch(`/orders/${id}/status`).set(auth(admin)).send({ status: 'PREPARING' });
        await request(app).patch(`/orders/${id}/status`).set(auth(admin))
            .send({ status: 'CANCELLED', reason: 'CUSTOMER_REQUEST' });

        const res = await getMine(admin, id);

        expect(res.body.history.map((h: { toStatus: string; actor: string }) => [h.toStatus, h.actor])).toEqual([
            ['PENDING', 'CUSTOMER'],
            ['CONFIRMED', 'STORE'],
            ['PREPARING', 'STORE'],
            ['CANCELLED', 'STORE'],
        ]);
    });

    it('recusa da loja em pedido da propria conta tambem e da loja', async () => {
        const admin = await createAdmin();
        const { id } = await placeOrder(admin);
        await request(app).post(`/orders/${id}/reject`).set(auth(admin)).send({ reason: 'OUT_OF_STOCK' });

        const res = await getMine(admin, id);

        expect(res.body.history.at(-1)).toMatchObject({ toStatus: 'CANCELLED', actor: 'STORE' });
    });

    it('pedido de outro cliente responde 404, igual a pedido inexistente', async () => {
        const { id } = await placeOrder();
        const stranger = await createCustomer();

        const other = await getMine(stranger, id);
        const missing = await getMine(stranger, 999999);

        expect(other.status).toBe(404);
        expect(other.body).toEqual(missing.body);
    });

    it('id invalido ou acima do INTEGER responde 422', async () => {
        const customer = await createCustomer();

        expect((await getMine(customer, 'abc')).status).toBe(422);
        expect((await getMine(customer, '9999999999')).status).toBe(422);
    });

    it('sem login responde 401', async () => {
        const res = await request(app).get('/orders/my-orders/1');
        expect(res.status).toBe(401);
    });
});

describe('POST /orders/my-orders/:orderId/cancel', () => {

    it('cancela o pendente com CUSTOMER_REQUEST, devolve o estoque e registra o log', async () => {
        const { customer, product, id } = await placeOrder();
        expect(await stockOf(product)).toBe(8);

        const res = await cancelMine(customer, id, { note: '  Pedi errado  ' });

        expect(res.status).toBe(200);
        expect(res.body.status).toBe('CANCELLED');
        expect(await stockOf(product)).toBe(10);
        const change = await OrderStatusChange.findOne({ where: { orderId: id, toStatus: 'CANCELLED' } });
        expect(change).toMatchObject({
            fromStatus: 'PENDING', reason: 'CUSTOMER_REQUEST', note: 'Pedi errado', createdBy: customer.id,
        });
        const log = await AuditLog.findOne({ where: { action: 'ORDER_CANCELLED_BY_CUSTOMER' } });
        expect(log).toMatchObject({ userId: customer.id, createdBy: customer.id });

        const detail = await getMine(customer, id);
        expect(detail.body.history.at(-1)).toMatchObject({ toStatus: 'CANCELLED', actor: 'CUSTOMER', reason: 'CUSTOMER_REQUEST' });
    });

    it('sem observacao tambem cancela', async () => {
        const { customer, id } = await placeOrder();

        const res = await cancelMine(customer, id);

        expect(res.status).toBe(200);
        const change = await OrderStatusChange.findOne({ where: { orderId: id, toStatus: 'CANCELLED' } });
        expect(change!.note).toBeNull();
    });

    it('o motivo enviado pelo cliente e ignorado: e sempre CUSTOMER_REQUEST', async () => {
        const { customer, id } = await placeOrder();

        await cancelMine(customer, id, { reason: 'OUT_OF_STOCK' });

        const change = await OrderStatusChange.findOne({ where: { orderId: id, toStatus: 'CANCELLED' } });
        expect(change!.reason).toBe('CUSTOMER_REQUEST');
    });

    it('pedido ja aceito responde 409 e nao mexe em nada', async () => {
        const admin = await createAdmin();
        const { customer, product, id } = await placeOrder();
        await request(app).post(`/orders/${id}/accept`).set(auth(admin));

        const res = await cancelMine(customer, id);

        expect(res.status).toBe(409);
        expect(res.body.message).toBe('O pedido não está mais pendente: está confirmado.');
        expect((await Order.findByPk(id))!.status).toBe('CONFIRMED');
        expect(await stockOf(product)).toBe(8);
    });

    it('cancelar duas vezes: a segunda responde 409 e o estoque volta uma vez so', async () => {
        const { customer, product, id } = await placeOrder();

        await cancelMine(customer, id);
        const second = await cancelMine(customer, id);

        expect(second.status).toBe(409);
        expect(await stockOf(product)).toBe(10);
    });

    it('pedido de outro cliente responde 404 e continua pendente', async () => {
        const { product, id } = await placeOrder();
        const stranger = await createCustomer();

        const res = await cancelMine(stranger, id);

        expect(res.status).toBe(404);
        expect((await Order.findByPk(id))!.status).toBe('PENDING');
        expect(await stockOf(product)).toBe(8);
    });

    it('cancelamento e aceite ao mesmo tempo: um ganha, o outro recebe 409', async () => {
        const admin = await createAdmin();
        const { customer, product, id } = await placeOrder();

        const [cancel, acceptRes] = await Promise.all([
            cancelMine(customer, id),
            request(app).post(`/orders/${id}/accept`).set(auth(admin)),
        ]);

        expect([cancel.status, acceptRes.status].sort()).toEqual([200, 409]);
        const order = (await Order.findByPk(id))!;
        const changes = await OrderStatusChange.count({ where: { orderId: id } });
        expect(changes).toBe(2);
        expect(await stockOf(product)).toBe(order.status === 'CANCELLED' ? 10 : 8);
    });

    it.each([
        ['observacao que nao e texto', { note: 123 }],
        ['observacao longa demais', { note: 'x'.repeat(501) }],
    ])('corpo invalido responde 422 (%s)', async (_label, body) => {
        const { customer, id } = await placeOrder();

        const res = await cancelMine(customer, id, body);

        expect(res.status).toBe(422);
        expect((await Order.findByPk(id))!.status).toBe('PENDING');
    });

    it('token de API nao cancela: o escopo de leitura responde 403', async () => {
        const res = await request(app)
            .post('/orders/my-orders/1/cancel')
            .set({ Authorization: `Bearer pedeai_${'f'.repeat(43)}` });

        expect(res.status).toBe(403);
    });
});
