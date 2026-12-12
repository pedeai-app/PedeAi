import { randomUUID } from 'crypto';
import request from 'supertest';
import app from '../../src/app';
import { Customer } from '../../src/models/Customer';
import { Product } from '../../src/models/Product';
import { Purchase } from '../../src/models/Purchase';
import { PurchaseItem } from '../../src/models/PurchaseItem';
import { StockMovement } from '../../src/models/StockMovement';
import { UserPermission } from '../../src/models/UserPermission';
import { Permission } from '../../src/enum/Permission';
import { readPdvCsv } from '../../src/import/pdvCsv';
import productImportService from '../../src/services/productImportService';
import { weightedAverageCost } from '../../src/services/purchaseService';
import { MAX_STOCK } from '../../src/utils/stockLimits';
import { addDays, todayInStore } from '../../src/utils/storeTime';
import { createAdmin, createCashier, createCustomer, createProduct, tokenFor } from './helpers/factories';

const auth = (customer: Customer) => ({ Authorization: `Bearer ${tokenFor(customer)}` });

const purchase = (who: Customer, body: object) => request(app).post('/purchases').set(auth(who)).send(body);

const costOf = async (id: number) => (await Product.scope('withCost').findByPk(id))!.averageCost;

const messages = (res: request.Response) => res.body.errors.map((e: { mensagem: string }) => e.mensagem);

const CSV_HEADER =
    'Código;Nome;Código de Barras;Categoria;Código do Produto;Valor de Custo;Valor de Venda;Estoque;Tipo;Pesável;Composição';

const importCsv = (...lines: string[]) =>
    productImportService.importProducts(
        readPdvCsv(Buffer.from([CSV_HEADER, ...lines].join('\r\n'), 'latin1')),
        { dryRun: false },
    );

describe('Custo medio ponderado (regra pura)', () => {

    it('pondera pelo estoque de antes e arredonda em centavos', () => {
        // (10 x 4,00 + 20 x 5,00) / 30 = 4,666...
        expect(weightedAverageCost(10, 4, 20, 5)).toBe(4.67);
    });

    it('sem estoque ou sem custo anterior, vale o custo da compra', () => {
        expect(weightedAverageCost(0, 4, 20, 5)).toBe(5);
        expect(weightedAverageCost(-3, 4, 20, 5)).toBe(5);
        expect(weightedAverageCost(10, null, 20, 5)).toBe(5);
    });

    it('meio centavo arredonda para cima, pelo decimal e nao pelo binario', () => {
        // (1 x 1,00 + 1 x 1,01) / 2 = 1,005, que em ponto flutuante e 1,00499...
        expect(weightedAverageCost(1, 1, 1, 1.01)).toBe(1.01);
    });
});

describe('Compras (com banco)', () => {

    it('lanca a compra: soma o estoque, grava a movimentacao e recalcula o custo medio', async () => {
        const admin = await createAdmin();
        const beer = await createProduct({ name: 'Cerveja', stock: 10, averageCost: '4.00' } as Partial<Product>);
        const ice = await createProduct({ name: 'Gelo', stock: 0 });

        const res = await purchase(admin, {
            supplier: '  Distribuidora Sul  ',
            invoiceNumber: '000123',
            purchasedAt: '2026-12-10',
            items: [
                { productId: ice.id, quantity: 5, unitCost: 7.5 },
                { productId: beer.id, quantity: 20, unitCost: 5 },
            ],
        });

        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({
            supplier: 'Distribuidora Sul',
            invoiceNumber: '000123',
            note: null,
            purchasedAt: '2026-12-10',
            totalAmount: '137.50',
            createdBy: admin.id,
            origin: 'API',
            author: { id: admin.id, name: admin.name },
        });
        expect(res.body.items.map((i: Record<string, unknown>) => [i.productId, i.quantity, i.unitCost, i.previousAverageCost, i.newAverageCost])).toEqual([
            [beer.id, 20, '5.00', '4.00', '4.67'],
            [ice.id, 5, '7.50', null, '7.50'],
        ]);
        expect(res.body.items[0].product).toEqual({ id: beer.id, name: 'Cerveja' });

        await beer.reload();
        expect(beer.stock).toBe(30);
        expect(await costOf(beer.id)).toBe('4.67');
        expect(await costOf(ice.id)).toBe('7.50');

        const movement = await StockMovement.findOne({ where: { productId: beer.id } });
        expect(movement).toMatchObject({ type: 'PURCHASE', quantity: 20, balanceAfter: 30, purchaseId: res.body.id, createdBy: admin.id });
    });

    it('sem data, a compra fica com o dia de hoje na loja', async () => {
        const admin = await createAdmin();
        const product = await createProduct();

        const res = await purchase(admin, { items: [{ productId: product.id, quantity: 1, unitCost: 1 }] });

        expect(res.status).toBe(201);
        expect(res.body.purchasedAt).toBe(todayInStore());
    });

    it('o mesmo id de novo devolve a compra gravada, sem lancar duas vezes', async () => {
        const admin = await createAdmin();
        const product = await createProduct({ stock: 0 });
        const id = randomUUID();
        const body = { id, items: [{ productId: product.id, quantity: 6, unitCost: 2 }] };

        expect((await purchase(admin, body)).status).toBe(201);
        const again = await purchase(admin, body);

        expect(again.status).toBe(200);
        expect(again.body.id).toBe(id);
        await product.reload();
        expect(product.stock).toBe(6);
        expect(await StockMovement.count({ where: { type: 'PURCHASE' } })).toBe(1);
    });

    it('produto inexistente desfaz a compra inteira', async () => {
        const admin = await createAdmin();
        const product = await createProduct({ stock: 1 });

        const res = await purchase(admin, {
            items: [
                { productId: product.id, quantity: 3, unitCost: 2 },
                { productId: 999, quantity: 1, unitCost: 2 },
            ],
        });

        expect(res.status).toBe(404);
        expect(res.body.message).toBe('Produto 999 não encontrado.');
        await product.reload();
        expect(product.stock).toBe(1);
        expect(await Purchase.count()).toBe(0);
        expect(await PurchaseItem.count()).toBe(0);
        expect(await StockMovement.count()).toBe(0);
    });

    it('recusa entrada que passaria do teto do estoque', async () => {
        const admin = await createAdmin();
        const product = await createProduct({ name: 'Gelo', stock: MAX_STOCK - 1 });

        const res = await purchase(admin, { items: [{ productId: product.id, quantity: 2, unitCost: 1 }] });

        expect(res.status).toBe(409);
        expect(res.body.message).toBe(`O estoque de "Gelo" passaria de ${MAX_STOCK}: tem ${MAX_STOCK - 1}.`);
        expect(await Purchase.count()).toBe(0);
    });

    it('valida os itens numa lista so, com o numero de cada um', async () => {
        const admin = await createAdmin();
        const product = await createProduct();

        const res = await purchase(admin, {
            items: [
                { productId: product.id, quantity: 1, unitCost: 1.005 },
                { productId: product.id, quantity: '2', unitCost: 1 },
                'x',
            ],
        });

        expect(res.status).toBe(422);
        expect(messages(res)).toEqual([
            'Item 1: o custo unitário pode ter no máximo 2 casas decimais. ' +
            'Item 2: produto repetido na compra; some as quantidades numa linha só. ' +
            'Item 2: a quantidade deve ser um inteiro de 1 a 1000000. ' +
            'Item 3: envie produto, quantidade e custo.',
        ]);
    });

    it('o mesmo id em duas requisicoes simultaneas lanca uma vez so', async () => {
        const admin = await createAdmin();
        const product = await createProduct({ stock: 0 });
        const body = { id: randomUUID(), items: [{ productId: product.id, quantity: 4, unitCost: 2 }] };

        const results = await Promise.all([purchase(admin, body), purchase(admin, body)]);

        expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
        expect(results[0].body.id).toBe(body.id);
        expect(results[1].body.id).toBe(body.id);
        await product.reload();
        expect(product.stock).toBe(4);
        expect(await Purchase.count()).toBe(1);
    });

    it('compras simultaneas no mesmo produto se enfileiram no estoque e no custo', async () => {
        const admin = await createAdmin();
        const product = await createProduct({ stock: 0 });

        const results = await Promise.all([
            purchase(admin, { items: [{ productId: product.id, quantity: 10, unitCost: 4 }] }),
            purchase(admin, { items: [{ productId: product.id, quantity: 10, unitCost: 6 }] }),
        ]);

        expect(results.map((r) => r.status)).toEqual([201, 201]);
        await product.reload();
        expect(product.stock).toBe(20);
        // Qualquer ordem da (10 x a + 10 x b) / 20.
        expect(await costOf(product.id)).toBe('5.00');
        const balances = (await StockMovement.findAll({ where: { productId: product.id } })).map((m) => m.balanceAfter);
        expect(balances.sort((a, b) => a - b)).toEqual([10, 20]);
    });

    it('produto com estoque negativo que a entrada nao cobre: 409, nao 500', async () => {
        const admin = await createAdmin();
        const product = await createProduct({ name: 'Gelo', stock: 0 });
        await Product.update({ stock: -5 }, { where: { id: product.id } });

        const res = await purchase(admin, { items: [{ productId: product.id, quantity: 2, unitCost: 1 }] });

        expect(res.status).toBe(409);
        expect(res.body.message).toBe(
            'O estoque de "Gelo" está negativo (-5) e continuaria negativo com a entrada de 2; ajuste o estoque antes.',
        );
        expect(await Purchase.count()).toBe(0);
    });

    it('recusa total acima da coluna e custo com sobra de casas decimais', async () => {
        const admin = await createAdmin();
        const product = await createProduct();

        const overTotal = await purchase(admin, { items: [{ productId: product.id, quantity: 101, unitCost: 99_999_999.99 }] });
        expect(overTotal.status).toBe(422);
        expect(messages(overTotal)[0]).toMatch(/^O total da compra passaria de R\$\s9\.999\.999\.999,99; divida em mais de uma compra\.$/);

        const hiddenDecimals = await purchase(admin, { items: [{ productId: product.id, quantity: 1, unitCost: 1.000000009 }] });
        expect(messages(hiddenDecimals)).toEqual(['Item 1: o custo unitário pode ter no máximo 2 casas decimais.']);
        expect(await Purchase.count()).toBe(0);
    });

    it('valida a lista vazia, a data futura e os textos longos', async () => {
        const admin = await createAdmin();

        const res = await purchase(admin, {
            items: [],
            purchasedAt: addDays(todayInStore(), 1),
            supplier: 'x'.repeat(151),
        });

        expect(res.status).toBe(422);
        expect(messages(res).sort()).toEqual([
            'A data da compra não pode ser no futuro.',
            'Envie de 1 a 100 itens na compra.',
            'O fornecedor pode ter no máximo 150 caracteres.',
        ]);
    });

    it('exige REGISTER_PURCHASE; token de API so consulta', async () => {
        const product = await createProduct();
        const body = { items: [{ productId: product.id, quantity: 1, unitCost: 1 }] };

        expect((await request(app).post('/purchases').send(body)).status).toBe(401);
        expect((await purchase(await createCustomer(), body)).status).toBe(403);

        const cashier = await createCashier();
        expect((await purchase(cashier, body)).status).toBe(403);
        expect((await request(app).get('/purchases').set(auth(cashier))).status).toBe(403);

        const admin = await createAdmin();
        await UserPermission.create({ userId: cashier.id, permission: Permission.REGISTER_PURCHASE, grantedBy: admin.id });
        expect((await purchase(cashier, body)).status).toBe(201);

        const issued = await request(app).post('/api-tokens').set(auth(admin)).send({ name: 'MCP' });
        const apiToken = { Authorization: `Bearer ${issued.body.token}` };
        expect((await request(app).get('/purchases').set(apiToken)).status).toBe(200);
        expect((await request(app).post('/purchases').set(apiToken).send(body)).status).toBe(403);
    });

    it('lista do dia mais novo para o mais antigo e filtra por produto e periodo', async () => {
        const admin = await createAdmin();
        const beer = await createProduct({ name: 'Cerveja' });
        const ice = await createProduct({ name: 'Gelo' });

        await purchase(admin, { supplier: 'A', purchasedAt: '2026-12-01', items: [{ productId: beer.id, quantity: 1, unitCost: 1 }] });
        await purchase(admin, { supplier: 'B', purchasedAt: '2026-12-08', items: [{ productId: ice.id, quantity: 1, unitCost: 1 }] });
        await purchase(admin, { supplier: 'C', purchasedAt: '2026-12-05', items: [{ productId: beer.id, quantity: 1, unitCost: 1 }] });

        const all = await request(app).get('/purchases').set(auth(admin));
        expect(all.status).toBe(200);
        expect(all.body.data.map((p: { supplier: string }) => p.supplier)).toEqual(['B', 'C', 'A']);
        expect(all.body.data[0].items).toBeUndefined();

        const beerOnly = await request(app).get(`/purchases?productId=${beer.id}`).set(auth(admin));
        expect(beerOnly.body.data.map((p: { supplier: string }) => p.supplier)).toEqual(['C', 'A']);

        const period = await request(app).get('/purchases?from=2026-12-02&to=2026-12-08').set(auth(admin));
        expect(period.body.data.map((p: { supplier: string }) => p.supplier)).toEqual(['B', 'C']);
    });

    it('filtro invalido na listagem e 422', async () => {
        const admin = await createAdmin();

        const res = await request(app).get('/purchases?productId=abc&from=2026-13-01').set(auth(admin));

        expect(res.status).toBe(422);
        expect(res.body.errors.map((e: { campo: string }) => e.campo).sort()).toEqual(['from', 'productId']);
    });

    it('detalhe com os itens; id invalido e 422, inexistente e 404', async () => {
        const admin = await createAdmin();
        const product = await createProduct();
        const created = await purchase(admin, { items: [{ productId: product.id, quantity: 2, unitCost: 3 }] });

        const detail = await request(app).get(`/purchases/${created.body.id}`).set(auth(admin));
        expect(detail.status).toBe(200);
        expect(detail.body.items).toHaveLength(1);

        expect((await request(app).get('/purchases/abc').set(auth(admin))).status).toBe(422);
        expect((await request(app).get(`/purchases/${randomUUID()}`).set(auth(admin))).status).toBe(404);
    });

    it('o custo medio nao sai nas rotas publicas de produto', async () => {
        const product = await createProduct({ averageCost: '4.00' } as Partial<Product>);

        const list = await request(app).get('/products');
        const detail = await request(app).get(`/products/${product.id}`);

        expect(list.body.data[0]).not.toHaveProperty('averageCost');
        expect(detail.body).not.toHaveProperty('averageCost');
        expect(detail.body.name).toBe(product.name);
    });
});

describe('Custo inicial da importacao do PDV (com banco)', () => {

    it('produto novo ganha o custo do PDV; custo zero fica sem custo', async () => {
        const r = await importCsv(
            '50;CERVEJA ORIGINAL 600ML;SEM GTIN;CERVEJA;50;5,37;12,90;10,00;00;Não;Não',
            '60;GELO 3KG;SEM GTIN;GELO;60;0,00;14,00;7,00;00;Não;Não',
        );

        expect(r.initialCosts).toBe(1);
        const beer = await Product.scope('withCost').findOne({ where: { pdvCode: '50' } });
        const ice = await Product.scope('withCost').findOne({ where: { pdvCode: '60' } });
        expect(beer!.averageCost).toBe('5.37');
        expect(ice!.averageCost).toBeNull();
    });

    it('custo abaixo de meio centavo fica sem custo, nao com custo zero', async () => {
        const r = await importCsv('80;CERVEJA LATA 350ML;SEM GTIN;CERVEJA;80;0,004;5,00;100,00;00;Não;Não');

        expect(r.initialCosts).toBe(0);
        expect((await Product.scope('withCost').findOne({ where: { pdvCode: '80' } }))!.averageCost).toBeNull();
    });

    it('so preenche quem ainda nao tem custo: o custo das compras nao e sobrescrito', async () => {
        await importCsv(
            '50;CERVEJA ORIGINAL 600ML;SEM GTIN;CERVEJA;50;0,00;12,90;10,00;00;Não;Não',
            '70;SUCO 300 ML;SEM GTIN;SUCO;70;2,00;5,00;3,00;00;Não;Não',
        );
        const juice = await Product.scope('withCost').findOne({ where: { pdvCode: '70' } });
        await juice!.update({ averageCost: '2.40' });

        const r = await importCsv(
            '50;CERVEJA ORIGINAL 600ML;SEM GTIN;CERVEJA;50;5,37;12,90;10,00;00;Não;Não',
            '70;SUCO 300 ML;SEM GTIN;SUCO;70;9,99;5,00;3,00;00;Não;Não',
        );

        expect(r.initialCosts).toBe(1);
        expect(r.updated).toBe(1);
        expect(r.unchanged).toBe(1);
        expect((await Product.scope('withCost').findOne({ where: { pdvCode: '50' } }))!.averageCost).toBe('5.37');
        expect((await Product.scope('withCost').findOne({ where: { pdvCode: '70' } }))!.averageCost).toBe('2.40');
    });
});
