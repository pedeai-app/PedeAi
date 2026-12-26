import request from 'supertest';
import app from '../../src/app';
import { AuditLog } from '../../src/models/AuditLog';
import { OrderItem } from '../../src/models/OrderItem';
import { Product } from '../../src/models/Product';
import { readPdvCsv } from '../../src/import/pdvCsv';
import productImportService from '../../src/services/productImportService';
import { createAdmin, createCartWith, createCustomer, createProduct, tokenFor } from './helpers/factories';

describe('Preco promocional do produto', () => {

    async function adminAuth() {
        return { Authorization: `Bearer ${tokenFor(await createAdmin())}` };
    }

    describe('cadastro', () => {
        it('admin cria com promocao, muda e tira', async () => {
            const auth = await adminAuth();

            const created = await request(app).post('/products').set(auth)
                .send({ name: 'Chopp IPA', price: '19.90', promotionalPrice: '14.90' });
            expect(created.status).toBe(201);
            const url = `/products/${created.body.id}`;
            expect((await request(app).get(url)).body).toMatchObject({ price: '19.90', promotionalPrice: '14.90' });

            // Sem a chave, a promocao fica como esta.
            await request(app).put(url).set(auth).send({ minStock: 3 }).expect(200);
            expect((await request(app).get(url)).body.promotionalPrice).toBe('14.90');

            await request(app).put(url).set(auth).send({ promotionalPrice: null }).expect(200);
            expect((await request(app).get(url)).body.promotionalPrice).toBeNull();
        });

        it.each([
            ['igual ao preco', { promotionalPrice: 25.9 }],
            ['maior que o preco', { promotionalPrice: 30 }],
            ['preco normal baixado ate a promocao', { price: 20 }],
        ])('recusa com 400: %s', async (_title, body) => {
            const product = await createProduct({ price: 25.9, promotionalPrice: 20 });

            const res = await request(app).put(`/products/${product.id}`).set(await adminAuth()).send(body);

            expect(res.status).toBe(400);
            expect(res.body.message).toBe('O preço promocional deve ser menor que o preço normal.');
            expect(await Product.findByPk(product.id)).toMatchObject({ price: '25.90', promotionalPrice: '20.00' });
        });

        it('recusa criar com promocao que nao baixa o preco', async () => {
            const res = await request(app).post('/products').set(await adminAuth())
                .send({ name: 'Chopp IPA', price: 10, promotionalPrice: 10 });

            expect(res.status).toBe(400);
            expect(await Product.count()).toBe(0);
        });

        it.each([[0], [-1], ['abc'], [''], [[1, 2]], [0.004], [1.005], [100000000]])('recusa valor invalido com 422: %p', async (promotionalPrice) => {
            const product = await createProduct();

            const res = await request(app).put(`/products/${product.id}`).set(await adminAuth()).send({ promotionalPrice });

            expect(res.status).toBe(422);
        });

        it.each([[1.005], [0.001], [100000000], [[1, 2]]])('recusa preco normal invalido com 422: %p', async (price) => {
            const auth = await adminAuth();
            const product = await createProduct({ price: 1 });

            const created = await request(app).post('/products').set(auth).send({ name: 'Chopp IPA', price });
            const updated = await request(app).put(`/products/${product.id}`).set(auth).send({ price });

            expect([created.status, updated.status]).toEqual([422, 422]);
            expect((await Product.findByPk(product.id))!.price).toBe('1.00');
        });

        it('recusa editar sem corpo com 422', async () => {
            const product = await createProduct();

            const res = await request(app).put(`/products/${product.id}`).set(await adminAuth());

            expect(res.status).toBe(422);
        });

        it('grava no log a mudanca do preco normal e a promocao retirada', async () => {
            const auth = await adminAuth();
            const product = await createProduct({ name: 'Heineken', price: 8.5, promotionalPrice: 6.9 });
            const url = `/products/${product.id}`;

            await request(app).put(url).set(auth).send({ price: 9 }).expect(200);
            await request(app).put(url).set(auth).send({ promotionalPrice: null }).expect(200);

            const logs = await AuditLog.findAll({
                where: { action: 'PRODUCT_PRICE_CHANGED' }, order: [['createdAt', 'ASC']],
            });
            expect(logs.map((log) => log.details)).toMatchObject([
                { before: { price: '8.50', promotionalPrice: '6.90' }, after: { price: '9.00', promotionalPrice: '6.90' } },
                { before: { price: '9.00', promotionalPrice: '6.90' }, after: { price: '9.00', promotionalPrice: null } },
            ]);
        });

        it('grava o preco anterior e o novo no log, e so quando o preco muda', async () => {
            const auth = await adminAuth();
            const product = await createProduct({ name: 'Heineken', price: 8.5 });
            const url = `/products/${product.id}`;

            await request(app).put(url).set(auth).send({ price: '8.50', promotionalPrice: null, minStock: 2 }).expect(200);
            expect(await AuditLog.count({ where: { action: 'PRODUCT_PRICE_CHANGED' } })).toBe(0);

            await request(app).put(url).set(auth).send({ promotionalPrice: 6.9 }).expect(200);
            const logs = await AuditLog.findAll({ where: { action: 'PRODUCT_PRICE_CHANGED' } });
            expect(logs).toHaveLength(1);
            expect(logs[0].createdBy).not.toBeNull();
            expect(logs[0].details).toEqual({
                productId: product.id,
                before: { name: 'Heineken', price: '8.50', promotionalPrice: null, promotionAtCounter: false },
                after: { name: 'Heineken', price: '8.50', promotionalPrice: '6.90', promotionAtCounter: false },
            });
        });
    });

    describe('promocao no balcao', () => {
        it('nasce desligada, liga na edicao com log e volta a desligar quando a promocao sai', async () => {
            const auth = await adminAuth();
            const created = await request(app).post('/products').set(auth)
                .send({ name: 'Chopp IPA', price: 10, promotionalPrice: 8 });
            const url = `/products/${created.body.id}`;
            expect(created.body.promotionAtCounter).toBe(false);

            const on = await request(app).put(url).set(auth).send({ promotionAtCounter: true });
            expect(on.body).toMatchObject({ promotionalPrice: '8.00', promotionAtCounter: true });
            const log = await AuditLog.findOne({ where: { action: 'PRODUCT_PRICE_CHANGED' } });
            expect(log!.details).toMatchObject({ before: { promotionAtCounter: false }, after: { promotionAtCounter: true } });

            // Sem a chave, a escolha fica; sem a promocao, nao sobra para a proxima.
            await request(app).put(url).set(auth).send({ promotionalPrice: 7 }).expect(200);
            expect((await Product.findByPk(created.body.id))!.promotionAtCounter).toBe(true);
            await request(app).put(url).set(auth).send({ promotionalPrice: null }).expect(200);
            expect((await Product.findByPk(created.body.id))!.promotionAtCounter).toBe(false);
        });

        it('cria ja valendo no balcao, e ignora a escolha sem promocao', async () => {
            const auth = await adminAuth();
            const create = (body: object) =>
                request(app).post('/products').set(auth).send({ name: 'Chopp IPA', price: 10, promotionAtCounter: true, ...body });

            expect((await create({ promotionalPrice: 8 })).body.promotionAtCounter).toBe(true);
            expect((await create({})).body.promotionAtCounter).toBe(false);
        });

        it.each([['sim'], ['true'], [1], [null], [[true]]])('recusa valor invalido com 422: %p', async (promotionAtCounter) => {
            const product = await createProduct();

            const res = await request(app).put(`/products/${product.id}`).set(await adminAuth()).send({ promotionAtCounter });

            expect(res.status).toBe(422);
        });
    });

    it('?onSale=true lista so o que esta em promocao, junto com os outros filtros', async () => {
        const sale = await createProduct({ price: 10, promotionalPrice: 8 });
        await createProduct({ price: 10 });
        await createProduct({ price: 10, promotionalPrice: 10 });
        await createProduct({ price: 10, promotionalPrice: 0 });
        await createProduct({ price: 10, promotionalPrice: 8, active: false });

        const res = await request(app).get('/products?onSale=true&available=true');

        expect(res.body.data.map((p: Product) => p.id)).toEqual([sale.id]);
        expect(res.body.pagination.total).toBe(1);
    });

    describe('cobranca', () => {
        it('carrinho e pedido cobram o preco da promocao', async () => {
            const customer = await createCustomer();
            const auth = { Authorization: `Bearer ${tokenFor(customer)}` };
            const product = await createProduct({ price: 10, promotionalPrice: 7.5 });

            await request(app).post('/cart/add').set(auth).send({ productId: product.id, quantity: 2 }).expect(201);
            const cart = await request(app).get('/cart').set(auth);
            expect(cart.body.items[0].unitPrice).toBe('7.50');
            expect(cart.body.items[0]).not.toHaveProperty('previousUnitPrice');

            const order = await request(app).post('/orders/checkout').set(auth).send({ deliveryType: 'PICKUP' });
            expect(order.status).toBe(201);
            expect(Number(order.body.totalAmount)).toBe(15);
            expect(await OrderItem.findOne()).toMatchObject({ unitPrice: '7.50', quantity: 2 });
        });

        it('adicionar de novo e mudar a quantidade seguem no preco da promocao', async () => {
            const customer = await createCustomer();
            const auth = { Authorization: `Bearer ${tokenFor(customer)}` };
            const product = await createProduct({ price: 10 });
            await createCartWith(customer, product);
            await product.update({ promotionalPrice: 7.5 });

            // O item entrou a 10: a troca de quantidade ja responde com o preco de hoje.
            const { body: cart } = await request(app).get('/cart').set(auth);
            const changed = await request(app).put(`/cart/item/${cart.items[0].id}`).set(auth).send({ quantity: 2 });
            expect(changed.body).toMatchObject({ quantity: 2, unitPrice: '7.50', previousUnitPrice: '10.00' });

            const again = await request(app).post('/cart/add').set(auth).send({ productId: product.id, quantity: 1 });
            expect(again.body).toMatchObject({ quantity: 3, unitPrice: '7.50' });
        });

        it('promocao zerada direto no banco nao da o produto de graca', async () => {
            const customer = await createCustomer();
            await createCartWith(customer, await createProduct({ price: 6, promotionalPrice: 0 }));

            const order = await request(app).post('/orders/checkout')
                .set('Authorization', `Bearer ${tokenFor(customer)}`).send({ deliveryType: 'PICKUP' });

            expect(Number(order.body.totalAmount)).toBe(6);
        });

        it('promocao que acaba com o item no carrinho volta ao preco normal e avisa', async () => {
            const customer = await createCustomer();
            const auth = { Authorization: `Bearer ${tokenFor(customer)}` };
            const product = await createProduct({ price: 10, promotionalPrice: 7.5 });
            await request(app).post('/cart/add').set(auth).send({ productId: product.id, quantity: 1 }).expect(201);
            await product.update({ promotionalPrice: null });

            const cart = await request(app).get('/cart').set(auth);

            expect(cart.body.items[0]).toMatchObject({ unitPrice: '10.00', previousUnitPrice: '7.50' });
        });

        it('nunca cobra mais por causa de uma promocao vencida pelo preco normal', async () => {
            const customer = await createCustomer();
            const product = await createProduct({ price: 6, promotionalPrice: 7.5 });
            await createCartWith(customer, product);

            const order = await request(app).post('/orders/checkout')
                .set('Authorization', `Bearer ${tokenFor(customer)}`).send({ deliveryType: 'PICKUP' });

            expect(Number(order.body.totalAmount)).toBe(6);
        });
    });

    it('importacao do PDV mantem a promocao que ainda e desconto e tira a que deixou de ser', async () => {
        const kept = await createProduct({ pdvCode: '1', price: 10, promotionalPrice: 5 });
        const dropped = await createProduct({ pdvCode: '2', price: 10, promotionalPrice: 8, promotionAtCounter: true });
        const csv = [
            'Código;Nome;Código de Barras;Categoria;Código do Produto;Valor de Custo;Valor de Venda;Estoque;Tipo;Pesável;Composição',
            '1;DIPLOKO MORANGO;SEM GTIN;DIPLOKO;1;1,52;9,00;10,00;00;Não;Não',
            '2;DIPLOKO UVA;SEM GTIN;DIPLOKO;2;1,52;8,00;10,00;00;Não;Não',
        ].join('\r\n');

        await productImportService.importProducts(readPdvCsv(Buffer.from(csv, 'latin1')), { dryRun: false });

        expect(await Product.findByPk(kept.id)).toMatchObject({ price: '9.00', promotionalPrice: '5.00' });
        expect(await Product.findByPk(dropped.id)).toMatchObject({ price: '8.00', promotionalPrice: null, promotionAtCounter: false });
    });
});
