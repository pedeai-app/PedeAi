import request from 'supertest';
import app from '../../src/app';
import { Product } from '../../src/models/Product';
import { createAdmin, createProduct, tokenFor } from './helpers/factories';

describe('Estoque minimo do produto', () => {

    it('nasce zero quando nao vem no cadastro', async () => {
        const product = await createProduct();

        expect(product.minStock).toBe(0);
        const res = await request(app).get(`/products/${product.id}`);
        expect(res.body.minStock).toBe(0);
    });

    it('admin define no create e altera no update', async () => {
        const admin = await createAdmin();
        const auth = { Authorization: `Bearer ${tokenFor(admin)}` };

        const created = await request(app).post('/products').set(auth).send({ name: 'Chopp IPA', price: 19.9, minStock: 6 });
        const updated = await request(app).put(`/products/${created.body.id}`).set(auth).send({ minStock: 12 });

        expect(created.status).toBe(201);
        expect(created.body.minStock).toBe(6);
        expect(updated.status).toBe(200);
        expect((await Product.findByPk(created.body.id))!.minStock).toBe(12);
    });

    it.each([[-1], [1.5], ['abc'], [[1, 2]], [null], [2147483648]])('recusa estoque minimo invalido: %p', async (minStock) => {
        const admin = await createAdmin();
        const product = await createProduct();

        const res = await request(app)
            .put(`/products/${product.id}`)
            .set('Authorization', `Bearer ${tokenFor(admin)}`)
            .send({ minStock });

        expect(res.status).toBe(422);
        expect((await Product.findByPk(product.id))!.minStock).toBe(0);
    });
});
