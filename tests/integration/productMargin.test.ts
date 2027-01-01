import request from 'supertest';
import app from '../../src/app';
import { Category } from '../../src/models/Category';
import { Product } from '../../src/models/Product';
import { UserPermission } from '../../src/models/UserPermission';
import { LOW_MARGIN_PERCENT } from '../../src/services/productMargin';
import { createAdmin, createCashier, createCustomer, createProduct, tokenFor } from './helpers/factories';

describe('Custo, ganho e margem por produto', () => {
    let auth: { Authorization: string };
    let adminId: number;

    beforeEach(async () => {
        const admin = await createAdmin();
        adminId = admin.id;
        auth = { Authorization: `Bearer ${tokenFor(admin)}` };
    });

    const list = (query: object = {}) => request(app).get('/products/margins').set(auth).query(query);

    it.each([
        ['margem boa', { price: 5.5, averageCost: '3.50' }, { averageCost: '3.50', profit: '2.00', margin: '36.4', marginLevel: 'OK' }],
        ['pouco ganho', { price: 9, averageCost: '8.10' }, { profit: '0.90', margin: '10.0', marginLevel: 'LOW' }],
        ['exatamente no limite', { price: 10, averageCost: '8.50' }, { margin: `${LOW_MARGIN_PERCENT}.0`, marginLevel: 'OK' }],
        ['prejuizo', { price: 7, averageCost: '7.50' }, { profit: '-0.50', margin: '-7.1', marginLevel: 'LOSS' }],
        ['promocao: conta o preco cobrado', { price: 10, promotionalPrice: 7, averageCost: '7.50' }, { profit: '-0.50', marginLevel: 'LOSS' }],
        ['promocao que nao baixa o preco nao conta', { price: 10, promotionalPrice: 12, averageCost: '5.00' }, { profit: '5.00', marginLevel: 'OK' }],
        ['ganho zero', { price: 5, averageCost: '5.00' }, { profit: '0.00', margin: '0.0', marginLevel: 'LOW' }],
        ['custo zero', { price: 5, averageCost: '0.00' }, { profit: '5.00', margin: '100.0', marginLevel: 'OK' }],
        ['sem custo', { price: 5 }, { averageCost: null, profit: null, margin: null, marginLevel: null }],
    ])('%s, e o filtro concorda com o nivel', async (_title, data, expected) => {
        await createProduct(data as Partial<Product>);

        const res = await list();
        expect(res.status).toBe(200);
        expect(res.body.data).toEqual([expect.objectContaining(expected)]);

        const isLow = ['LOW', 'LOSS'].includes(res.body.data[0].marginLevel);
        expect((await list({ lowMargin: true })).body.pagination.total).toBe(isLow ? 1 : 0);
    });

    it('combina com categoria, sem foto e paginacao, e traz a categoria', async () => {
        const category = await Category.create({ name: 'Cervejas' });
        const low = { price: 10, averageCost: '9.50' };
        await createProduct({ ...low, categoryId: category.id });
        await createProduct({ ...low, categoryId: category.id, imageUrl: 'https://img/1.jpg' });
        await createProduct(low);

        const res = await list({ lowMargin: true, categoryId: category.id, withoutImage: true, limit: 1 });
        expect(res.body.pagination).toMatchObject({ total: 1, totalPages: 1 });
        expect(res.body.data[0].category.name).toBe('Cervejas');
    });

    // Acima do INTEGER do Postgres a consulta estouraria: como todo filtro invalido, nao entra.
    it.each(['/products', '/products/margins'])('%s ignora categoria que nao cabe num id', async (path) => {
        await createProduct();
        const res = await request(app).get(path).set(auth).query({ categoryId: 2147483648 });
        expect(res.status).toBe(200);
        expect(res.body.pagination.total).toBe(1);
    });

    it('so quem ve relatorios ve o custo', async () => {
        const cashier = await createCashier();
        const as = (token?: string) => {
            const call = request(app).get('/products/margins');
            return token ? call.set({ Authorization: `Bearer ${token}` }) : call;
        };
        expect((await as()).status).toBe(401);
        expect((await as(tokenFor(await createCustomer()))).status).toBe(403);
        expect((await as(tokenFor(cashier))).status).toBe(403);

        await UserPermission.create({ userId: cashier.id, permission: 'VIEW_REPORTS', grantedBy: adminId });
        expect((await as(tokenFor(cashier))).status).toBe(200);
    });

    it('a lista publica nao mostra custo nem obedece ao filtro que o revelaria', async () => {
        await createProduct({ price: 10, averageCost: '2.00' });

        const res = await request(app).get('/products').query({ lowMargin: true });
        expect(res.body.pagination.total).toBe(1);
        expect(res.body.data[0]).not.toHaveProperty('averageCost');
        expect(res.body.data[0]).not.toHaveProperty('margin');
    });
});
