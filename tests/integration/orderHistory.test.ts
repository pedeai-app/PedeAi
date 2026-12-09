import request from 'supertest';
import app from '../../src/app';
import { OrderItem } from '../../src/models/OrderItem';
import { Product } from '../../src/models/Product';
import { createAdmin, createCartWith, createCustomer, createProduct, tokenFor } from './helpers/factories';

describe('Historico de pedidos (com banco)', () => {

    const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

    async function pedido(product: Product, quantity = 2) {
        const customer = await createCustomer();
        await createCartWith(customer, product, quantity);
        const res = await request(app).post('/orders/checkout').set(auth(tokenFor(customer))).send({});
        return { customer, id: res.body.id as number };
    }

    // Cancelar exige motivo (ADR-0005); nos outros status ele e ignorado.
    const mudarStatus = (token: string, id: number, status: string) =>
        request(app).patch(`/orders/${id}/status`).set(auth(token)).send({ status, reason: 'OUT_OF_STOCK' });

    it('recusa excluir produto vendido e preserva os itens', async () => {
        const admin = await createAdmin();
        const product = await createProduct();
        const { id } = await pedido(product);

        const res = await request(app).delete(`/products/${product.id}`).set(auth(tokenFor(admin)));

        expect(res.status).toBe(409);
        expect(await OrderItem.count({ where: { orderId: id } })).toBe(1);
    });

    // Simula o pedido fechando entre a contagem e o destroy.
    it('responde 409 quando quem recusa a exclusao e o banco', async () => {
        const admin = await createAdmin();
        const product = await createProduct();
        await pedido(product);
        const count = jest.spyOn(OrderItem, 'count').mockResolvedValueOnce(0);

        const res = await request(app).delete(`/products/${product.id}`).set(auth(tokenFor(admin)));

        count.mockRestore();
        expect(res.status).toBe(409);
    });

    it('o banco tambem recusa apagar produto vendido', async () => {
        const product = await createProduct();
        await pedido(product);

        await expect(product.destroy()).rejects.toThrow();
    });

    it('exclui produto que nunca foi vendido', async () => {
        const admin = await createAdmin();
        const product = await createProduct();

        const res = await request(app).delete(`/products/${product.id}`).set(auth(tokenFor(admin)));

        expect(res.status).toBe(204);
    });

    it('devolve o estoque ao cancelar, uma vez so', async () => {
        const admin = tokenFor(await createAdmin());
        const product = await createProduct({ stock: 5 });
        const { id } = await pedido(product, 3);

        expect((await mudarStatus(admin, id, 'CANCELLED')).status).toBe(200);
        // O segundo cancelamento e recusado: cancelado e final.
        expect((await mudarStatus(admin, id, 'CANCELLED')).status).toBe(409);

        await product.reload();
        expect(product.stock).toBe(5);
    });

    it('nao reabre pedido cancelado', async () => {
        const admin = tokenFor(await createAdmin());
        const { id } = await pedido(await createProduct());
        await mudarStatus(admin, id, 'CANCELLED');

        const res = await mudarStatus(admin, id, 'PENDING');

        expect(res.status).toBe(409);
    });

    it('lista os pedidos do mais recente para o mais antigo', async () => {
        const admin = tokenFor(await createAdmin());
        const product = await createProduct();
        const primeiro = await pedido(product, 1);
        const segundo = await pedido(product, 1);

        const res = await request(app).get('/orders').set(auth(admin));

        expect(res.body.data.map((o: { id: number }) => o.id)).toEqual([segundo.id, primeiro.id]);
    });
});
