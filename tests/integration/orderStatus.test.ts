import request from 'supertest';
import app from '../../src/app';
import { Customer } from '../../src/models/Customer';
import { Order } from '../../src/models/Order';
import { OrderStatusChange } from '../../src/models/OrderStatusChange';
import { AuditLog } from '../../src/models/AuditLog';
import { UserPermission } from '../../src/models/UserPermission';
import { Product } from '../../src/models/Product';
import { OrderStatus } from '../../src/enum/OrderStatus';
import { DeliveryType } from '../../src/enum/DeliveryType';
import { Permission } from '../../src/enum/Permission';
import { Role } from '../../src/enum/Role';
import { canTransition } from '../../src/services/orderTransitions';
import {
    createAdmin,
    createCartWith,
    createCashier,
    createCustomer,
    createProduct,
    tokenFor,
} from './helpers/factories';

const auth = (customer: Customer) => ({ Authorization: `Bearer ${tokenFor(customer)}` });

// Pedido de verdade, pelo checkout: e ele que grava o primeiro registro do historico.
async function placeOrder(product?: Product, quantity = 2) {
    const customer = await createCustomer();
    await createCartWith(customer, product ?? await createProduct({ stock: 10 }), quantity);
    const res = await request(app).post('/orders/checkout').set(auth(customer)).send({});
    expect(res.status).toBe(201);
    return { customer, id: res.body.id as number };
}

const accept = (who: Customer, id: number) => request(app).post(`/orders/${id}/accept`).set(auth(who));
const reject = (who: Customer, id: number, body: object) =>
    request(app).post(`/orders/${id}/reject`).set(auth(who)).send(body);
const patchStatus = (who: Customer, id: number, body: object) =>
    request(app).patch(`/orders/${id}/status`).set(auth(who)).send(body);

describe('Sequencia de status (regra pura)', () => {

    it('entrega passa por todos os passos; retirada pode pular a saida para entrega', () => {
        expect(canTransition(OrderStatus.PENDING, OrderStatus.DELIVERED, DeliveryType.DELIVERY)).toBe(false);
        expect(canTransition(OrderStatus.CONFIRMED, OrderStatus.DELIVERED, DeliveryType.DELIVERY)).toBe(false);
        expect(canTransition(OrderStatus.CONFIRMED, OrderStatus.DELIVERED, DeliveryType.PICKUP)).toBe(true);
        expect(canTransition(OrderStatus.PREPARING, OrderStatus.OUT_FOR_DELIVERY, DeliveryType.PICKUP)).toBe(false);
        // Pedido antigo sem tipo e entrega.
        expect(canTransition(OrderStatus.CONFIRMED, OrderStatus.DELIVERED, null)).toBe(false);
    });

    it('cancelar vale de qualquer status aberto; entregue e cancelado sao finais', () => {
        for (const from of [OrderStatus.PENDING, OrderStatus.CONFIRMED, OrderStatus.PREPARING, OrderStatus.OUT_FOR_DELIVERY]) {
            expect(canTransition(from, OrderStatus.CANCELLED, DeliveryType.DELIVERY)).toBe(true);
        }
        for (const to of Object.values(OrderStatus)) {
            expect(canTransition(OrderStatus.DELIVERED, to, DeliveryType.DELIVERY)).toBe(false);
            expect(canTransition(OrderStatus.CANCELLED, to, DeliveryType.DELIVERY)).toBe(false);
        }
    });
});

describe('Historico do pedido', () => {

    it('o checkout grava o primeiro registro, pelo proprio cliente', async () => {
        const { customer, id } = await placeOrder();

        const history = await OrderStatusChange.findAll({ where: { orderId: id } });

        expect(history).toHaveLength(1);
        expect(history[0]).toMatchObject({
            fromStatus: null, toStatus: 'PENDING', reason: null, createdBy: customer.id, origin: 'API',
        });
    });

    it('o detalhe do pedido traz a linha do tempo em ordem, com o nome de quem mudou', async () => {
        const admin = await createAdmin({ name: 'Ana' });
        const { customer, id } = await placeOrder();
        await accept(admin, id);
        await patchStatus(admin, id, { status: 'PREPARING', note: 'Separando os itens' });

        const res = await request(app).get(`/orders/${id}`).set(auth(admin));

        expect(res.status).toBe(200);
        expect(res.body.history.map((h: { toStatus: string }) => h.toStatus)).toEqual(['PENDING', 'CONFIRMED', 'PREPARING']);
        expect(res.body.history[0].author).toEqual({ id: customer.id, name: customer.name });
        expect(res.body.history[1]).toMatchObject({ fromStatus: 'PENDING', author: { id: admin.id, name: 'Ana' } });
        expect(res.body.history[2].note).toBe('Separando os itens');
        expect(JSON.stringify(res.body.history)).not.toMatch(/email|password|senha/);
    });

    it('registros no mesmo instante seguem a ordem do fluxo', async () => {
        const admin = await createAdmin();
        const { id } = await placeOrder();
        // Como o backfill grava quando updatedAt <= createdAt: mesma data nos dois.
        const sameInstant = new Date('2026-11-05T12:00:00Z');
        await OrderStatusChange.update({ createdAt: sameInstant }, { where: { orderId: id } });
        await OrderStatusChange.create({
            orderId: id, fromStatus: 'PENDING', toStatus: 'CONFIRMED', origin: 'API', createdAt: sameInstant,
        });

        const res = await request(app).get(`/orders/${id}`).set(auth(admin));

        expect(res.body.history.map((h: { toStatus: string }) => h.toStatus)).toEqual(['PENDING', 'CONFIRMED']);
    });

    it('pedido que nao existe responde 404', async () => {
        const admin = await createAdmin();

        expect((await request(app).get('/orders/999999').set(auth(admin))).status).toBe(404);
        expect((await accept(admin, 999999)).status).toBe(404);
    });
});

describe('Aceitar e recusar', () => {

    it('aceita pedido pendente e registra no historico e na auditoria', async () => {
        const admin = await createAdmin();
        const { customer, id } = await placeOrder();

        const res = await accept(admin, id);

        expect(res.status).toBe(200);
        expect(res.body.status).toBe('CONFIRMED');
        const last = await OrderStatusChange.findOne({ where: { orderId: id, toStatus: 'CONFIRMED' } });
        expect(last).toMatchObject({ fromStatus: 'PENDING', createdBy: admin.id });
        const log = await AuditLog.findOne({ where: { action: 'ORDER_ACCEPTED' } });
        expect(log).toMatchObject({ userId: customer.id, createdBy: admin.id });
        expect(log!.details).toMatchObject({ orderId: id, from: 'PENDING', to: 'CONFIRMED' });
    });

    it('dois aceites ao mesmo tempo: um 200 e um 409, um registro so', async () => {
        const admin = await createAdmin();
        const cashier = await createCashier();
        const { id } = await placeOrder();

        const statuses = (await Promise.all([accept(admin, id), accept(cashier, id)])).map((r) => r.status).sort();

        expect(statuses).toEqual([200, 409]);
        expect(await OrderStatusChange.count({ where: { orderId: id, toStatus: 'CONFIRMED' } })).toBe(1);
        expect(await AuditLog.count({ where: { action: 'ORDER_ACCEPTED' } })).toBe(1);
    });

    it('aceite e recusa ao mesmo tempo: so um vale, e o estoque fica coerente', async () => {
        const admin = await createAdmin();
        const product = await createProduct({ stock: 10 });
        const { id } = await placeOrder(product, 3);

        const [a, r] = await Promise.all([
            accept(admin, id),
            reject(admin, id, { reason: 'OUT_OF_STOCK' }),
        ]);

        expect([a.status, r.status].sort()).toEqual([200, 409]);
        const order = await Order.findByPk(id);
        await product.reload();
        // Recusado devolve os 3; aceito fica com eles baixados.
        expect(product.stock).toBe(order!.status === 'CANCELLED' ? 10 : 7);
    });

    it('recusa com motivo, devolve o estoque e registra o motivo e a observacao', async () => {
        const admin = await createAdmin();
        const product = await createProduct({ stock: 10 });
        const { customer, id } = await placeOrder(product, 3);

        const res = await reject(admin, id, { reason: 'OUT_OF_STOCK', note: '  Acabou a IPA 500ml  ' });

        expect(res.status).toBe(200);
        expect(res.body.status).toBe('CANCELLED');
        await product.reload();
        expect(product.stock).toBe(10);
        const change = await OrderStatusChange.findOne({ where: { orderId: id, toStatus: 'CANCELLED' } });
        expect(change).toMatchObject({ reason: 'OUT_OF_STOCK', note: 'Acabou a IPA 500ml', createdBy: admin.id });
        const log = await AuditLog.findOne({ where: { action: 'ORDER_REJECTED' } });
        expect(log).toMatchObject({ userId: customer.id, createdBy: admin.id });
    });

    it('so aceita ou recusa pedido pendente', async () => {
        const admin = await createAdmin();
        const { id } = await placeOrder();
        await accept(admin, id);

        const again = await accept(admin, id);
        const late = await reject(admin, id, { reason: 'STORE_CLOSED' });

        expect(again.status).toBe(409);
        expect(again.body.message).toBe('O pedido não está mais pendente: está confirmado.');
        expect(late.status).toBe(409);
    });

    it.each([
        ['sem motivo', {}],
        ['motivo fora da lista', { reason: 'SEM_VONTADE' }],
        ['motivo em array', { reason: ['OTHER'] }],
        ['OTHER sem observacao', { reason: 'OTHER' }],
        ['OTHER com observacao em branco', { reason: 'OTHER', note: '   ' }],
        ['observacao longa', { reason: 'OUT_OF_STOCK', note: 'x'.repeat(501) }],
        ['observacao que nao e texto', { reason: 'OUT_OF_STOCK', note: 42 }],
    ])('recusa invalida (%s) responde 422 e nao mexe no pedido', async (_label, body) => {
        const admin = await createAdmin();
        const { id } = await placeOrder();

        const res = await reject(admin, id, body);

        expect(res.status).toBe(422);
        expect((await Order.findByPk(id))!.status).toBe('PENDING');
        expect(await OrderStatusChange.count({ where: { orderId: id } })).toBe(1);
    });

    it('OTHER com observacao vale', async () => {
        const admin = await createAdmin();
        const { id } = await placeOrder();

        const res = await reject(admin, id, { reason: 'OTHER', note: 'Endereço não encontrado pelo motoboy' });

        expect(res.status).toBe(200);
    });
});

describe('PATCH /orders/:orderId/status', () => {

    it('avanca um passo por vez e recusa salto com 409', async () => {
        const admin = await createAdmin();
        const { id } = await placeOrder();

        const jump = await patchStatus(admin, id, { status: 'DELIVERED' });
        expect(jump.status).toBe(409);
        expect(jump.body.message).toBe('Pedido pendente não pode passar para entregue.');

        for (const status of ['CONFIRMED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']) {
            expect((await patchStatus(admin, id, { status })).status).toBe(200);
        }
        expect(await OrderStatusChange.count({ where: { orderId: id } })).toBe(5);
        expect(await AuditLog.count({ where: { action: 'ORDER_STATUS_CHANGED' } })).toBe(3);
    });

    it('retirada no balcao vai de confirmado para entregue', async () => {
        const admin = await createAdmin();
        const customer = await createCustomer();
        await createCartWith(customer, await createProduct(), 1);
        const placed = await request(app).post('/orders/checkout').set(auth(customer)).send({ deliveryType: 'PICKUP' });
        const id = placed.body.id as number;
        await accept(admin, id);

        expect((await patchStatus(admin, id, { status: 'OUT_FOR_DELIVERY' })).status).toBe(409);
        expect((await patchStatus(admin, id, { status: 'DELIVERED' })).status).toBe(200);
    });

    it('cancelar exige motivo e devolve o estoque uma vez so', async () => {
        const admin = await createAdmin();
        const product = await createProduct({ stock: 5 });
        const { id } = await placeOrder(product, 3);
        await accept(admin, id);

        expect((await patchStatus(admin, id, { status: 'CANCELLED' })).status).toBe(422);
        expect((await patchStatus(admin, id, { status: 'CANCELLED', reason: 'PAYMENT_ISSUE' })).status).toBe(200);
        expect((await patchStatus(admin, id, { status: 'CANCELLED', reason: 'PAYMENT_ISSUE' })).status).toBe(409);

        await product.reload();
        expect(product.stock).toBe(5);
    });

    it('nao cancela pedido entregue', async () => {
        const admin = await createAdmin();
        const customer = await createCustomer();
        await createCartWith(customer, await createProduct(), 1);
        const placed = await request(app).post('/orders/checkout').set(auth(customer)).send({ deliveryType: 'PICKUP' });
        const id = placed.body.id as number;
        await accept(admin, id);
        await patchStatus(admin, id, { status: 'DELIVERED' });

        const res = await patchStatus(admin, id, { status: 'CANCELLED', reason: 'CUSTOMER_REQUEST' });

        expect(res.status).toBe(409);
    });

    it('motivo fora do cancelamento e ignorado', async () => {
        const admin = await createAdmin();
        const { id } = await placeOrder();

        await patchStatus(admin, id, { status: 'CONFIRMED', reason: 'OUT_OF_STOCK' });

        const change = await OrderStatusChange.findOne({ where: { orderId: id, toStatus: 'CONFIRMED' } });
        expect(change!.reason).toBeNull();
    });

    it.each([
        ['OTHER sem observacao', { reason: 'OTHER' }],
        ['motivo vazio', { reason: '' }],
        ['motivo fora da lista', { reason: 'SEM_VONTADE' }],
        ['observacao vazia', { note: '' }],
    ])('fora do cancelamento, motivo e ignorado mesmo invalido (%s)', async (_label, extra) => {
        const admin = await createAdmin();
        const { id } = await placeOrder();

        const res = await patchStatus(admin, id, { status: 'CONFIRMED', ...extra });

        expect(res.status).toBe(200);
        const change = await OrderStatusChange.findOne({ where: { orderId: id, toStatus: 'CONFIRMED' } });
        expect(change!.reason).toBeNull();
    });

    it('id acima do INTEGER do Postgres responde 422, nao 500', async () => {
        const admin = await createAdmin();
        const huge = '9999999999';

        for (const res of [
            await request(app).get(`/orders/${huge}`).set(auth(admin)),
            await request(app).post(`/orders/${huge}/accept`).set(auth(admin)),
            await request(app).post(`/orders/${huge}/reject`).set(auth(admin)).send({ reason: 'OUT_OF_STOCK' }),
            await request(app).patch(`/orders/${huge}/status`).set(auth(admin)).send({ status: 'CONFIRMED' }),
        ]) {
            expect(res.status).toBe(422);
        }
    });

    it('status invalido no filtro da listagem responde 422', async () => {
        const admin = await createAdmin();

        const res = await request(app).get('/orders?status=INVALIDO').set(auth(admin));

        expect(res.status).toBe(422);
    });
});

describe('Permissao MANAGE_ORDERS', () => {

    it('CASHIER gerencia pedidos pelo papel', async () => {
        const cashier = await createCashier();
        const { id } = await placeOrder();

        expect((await request(app).get('/orders').set(auth(cashier))).status).toBe(200);
        expect((await request(app).get(`/orders/${id}`).set(auth(cashier))).status).toBe(200);
        expect((await accept(cashier, id)).status).toBe(200);
    });

    it('CUSTOMER nao gerencia pedidos, nem com permissao extra gravada por engano', async () => {
        const admin = await createAdmin();
        const customer = await createCustomer();
        // A API nao concede extra a CUSTOMER; a linha simula um dado antigo ou manual.
        await UserPermission.create({ userId: customer.id, permission: Permission.MANAGE_ORDERS, grantedBy: admin.id });
        const { id } = await placeOrder();

        for (const res of [
            await request(app).get('/orders').set(auth(customer)),
            await request(app).get('/orders/pending-count').set(auth(customer)),
            await accept(customer, id),
            await reject(customer, id, { reason: 'OTHER', note: 'x' }),
        ]) {
            expect(res.status).toBe(403);
        }
        expect((await Order.findByPk(id))!.status).toBe('PENDING');
        // O perfil, que monta o menu do site, tambem ignora a extra.
        const profile = await request(app).get('/auth/profile').set(auth(customer));
        expect(profile.body.customer.effectivePermissions).toEqual([]);
    });

    it('rebaixado a CUSTOMER perde o acesso na hora, mesmo com o token antigo', async () => {
        const cashier = await createCashier();
        const token = tokenFor(cashier);
        await cashier.update({ role: Role.CUSTOMER });

        const res = await request(app).get('/orders').set({ Authorization: `Bearer ${token}` });

        expect(res.status).toBe(403);
    });
});

describe('Contador de pendentes', () => {

    it('conta so os pedidos pendentes', async () => {
        const admin = await createAdmin();
        const first = await placeOrder();
        await placeOrder();
        await placeOrder();
        await accept(admin, first.id);

        const res = await request(app).get('/orders/pending-count').set(auth(admin));

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ count: 2 });
    });
});
