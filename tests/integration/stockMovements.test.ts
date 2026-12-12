import request from 'supertest';
import app from '../../src/app';
import { Customer } from '../../src/models/Customer';
import { Product } from '../../src/models/Product';
import { StockMovement } from '../../src/models/StockMovement';
import { UserPermission } from '../../src/models/UserPermission';
import { Permission } from '../../src/enum/Permission';
import { StockMovementType } from '../../src/enum/StockMovementType';
import { readPdvCsv } from '../../src/import/pdvCsv';
import productImportService from '../../src/services/productImportService';
import { PRODUCT_FORM_ADJUSTMENT_REASON } from '../../src/services/productService';
import {
    createAdmin,
    createCartWith,
    createCashier,
    createCustomer,
    createProduct,
    tokenFor,
} from './helpers/factories';

const auth = (customer: Customer) => ({ Authorization: `Bearer ${tokenFor(customer)}` });

const movementsOf = (productId: number) =>
    StockMovement.findAll({ where: { productId }, order: [['createdAt', 'ASC']] });

const adjust = (who: Customer, body: object) =>
    request(app).post('/stock-movements/adjustments').set(auth(who)).send(body);

const CSV_HEADER =
    'Código;Nome;Código de Barras;Categoria;Código do Produto;Valor de Custo;Valor de Venda;Estoque;Tipo;Pesável;Composição';

const importCsv = (dryRun: boolean, ...lines: string[]) =>
    productImportService.importProducts(
        readPdvCsv(Buffer.from([CSV_HEADER, ...lines].join('\r\n'), 'latin1')),
        { dryRun },
    );

describe('Movimentacoes de estoque (com banco)', () => {

    describe('pedido', () => {

        it('o checkout grava a saida de cada produto com o saldo e o pedido', async () => {
            const customer = await createCustomer();
            const product = await createProduct({ stock: 5 });
            await createCartWith(customer, product, 3);

            const res = await request(app).post('/orders/checkout').set(auth(customer)).send({});
            expect(res.status).toBe(201);

            const [movement] = await movementsOf(product.id);
            expect(movement).toMatchObject({
                type: StockMovementType.ORDER_PLACED,
                quantity: -3,
                balanceAfter: 2,
                orderId: res.body.id,
                createdBy: customer.id,
                origin: 'API',
            });
            await product.reload();
            expect(product.stock).toBe(2);
        });

        it('o checkout recusado nao grava movimentacao', async () => {
            const customer = await createCustomer();
            const product = await createProduct({ stock: 1 });
            await createCartWith(customer, product, 5);

            const res = await request(app).post('/orders/checkout').set(auth(customer)).send({});
            expect(res.status).toBe(400);
            expect(await StockMovement.count()).toBe(0);
        });

        it('o cancelamento devolve o estoque com a movimentacao de quem cancelou', async () => {
            const admin = await createAdmin();
            const customer = await createCustomer();
            const product = await createProduct({ stock: 10 });
            await createCartWith(customer, product, 4);
            const placed = await request(app).post('/orders/checkout').set(auth(customer)).send({});

            const res = await request(app)
                .post(`/orders/${placed.body.id}/reject`)
                .set(auth(admin))
                .send({ reason: 'OUT_OF_STOCK' });
            expect(res.status).toBe(200);

            const movements = await movementsOf(product.id);
            expect(movements.map((m) => [m.type, m.quantity, m.balanceAfter])).toEqual([
                [StockMovementType.ORDER_PLACED, -4, 6],
                [StockMovementType.ORDER_CANCELLED, 4, 10],
            ]);
            expect(movements[1].createdBy).toBe(admin.id);
            expect(movements[1].orderId).toBe(placed.body.id);
        });
    });

    describe('ajuste manual', () => {

        it('grava o ajuste e muda o estoque', async () => {
            const admin = await createAdmin();
            const product = await createProduct({ stock: 10 });

            const res = await adjust(admin, { productId: product.id, quantity: -2, reason: '  Duas garrafas quebradas.  ' });

            expect(res.status).toBe(201);
            expect(res.body).toMatchObject({
                productId: product.id,
                type: 'MANUAL_ADJUSTMENT',
                quantity: -2,
                balanceAfter: 8,
                reason: 'Duas garrafas quebradas.',
                createdBy: admin.id,
            });
            await product.reload();
            expect(product.stock).toBe(8);
        });

        it('recusa deixar o estoque negativo e nao muda nada', async () => {
            const admin = await createAdmin();
            const product = await createProduct({ name: 'Gelo 3kg', stock: 2 });

            const res = await adjust(admin, { productId: product.id, quantity: -3, reason: 'Contagem' });

            expect(res.status).toBe(409);
            expect(res.body.message).toBe('O estoque de "Gelo 3kg" ficaria negativo: tem 2, a saída é de 3.');
            await product.reload();
            expect(product.stock).toBe(2);
            expect(await StockMovement.count()).toBe(0);
        });

        it('responde 404 para produto que nao existe', async () => {
            const admin = await createAdmin();
            const res = await adjust(admin, { productId: 999, quantity: 1, reason: 'Contagem' });
            expect(res.status).toBe(404);
            expect(res.body.message).toBe('Produto não encontrado.');
        });

        it('valida quantidade e motivo', async () => {
            const admin = await createAdmin();
            const product = await createProduct();

            const res = await adjust(admin, { productId: product.id, quantity: '-0', reason: ' a ' });

            expect(res.status).toBe(422);
            // As cadeias rodam em paralelo: a ordem dos erros nao e garantida.
            expect(res.body.errors.map((e: { mensagem: string }) => e.mensagem).sort()).toEqual([
                'A quantidade não pode ser zero.',
                'O motivo deve ter de 3 a 500 caracteres.',
            ]);
        });

        it('exige MANAGE_REGISTRATIONS: cliente e caixa sem a permissao ficam de fora', async () => {
            const product = await createProduct();
            const body = { productId: product.id, quantity: 1, reason: 'Contagem' };

            expect((await adjust(await createCustomer(), body)).status).toBe(403);

            const cashier = await createCashier();
            expect((await adjust(cashier, body)).status).toBe(403);

            const admin = await createAdmin();
            await UserPermission.create({ userId: cashier.id, permission: Permission.MANAGE_REGISTRATIONS, grantedBy: admin.id });
            expect((await adjust(cashier, body)).status).toBe(201);
        });
    });

    describe('extrato', () => {

        it('lista do mais novo para o mais antigo, com produto e autor, e filtra', async () => {
            const admin = await createAdmin({ name: 'Dona da Loja' });
            const beer = await createProduct({ name: 'Cerveja', stock: 10 });
            const ice = await createProduct({ name: 'Gelo', stock: 10 });

            await adjust(admin, { productId: beer.id, quantity: -1, reason: 'Primeiro' });
            await adjust(admin, { productId: ice.id, quantity: 5, reason: 'Segundo' });
            await adjust(admin, { productId: beer.id, quantity: 2, reason: 'Terceiro' });

            const all = await request(app).get('/stock-movements').set(auth(admin));
            expect(all.status).toBe(200);
            expect(all.body.pagination.total).toBe(3);
            expect(all.body.data.map((m: { reason: string }) => m.reason)).toEqual(['Terceiro', 'Segundo', 'Primeiro']);
            expect(all.body.data[0].product).toEqual({ id: beer.id, name: 'Cerveja' });
            expect(all.body.data[0].author).toEqual({ id: admin.id, name: 'Dona da Loja' });

            const beerOnly = await request(app).get(`/stock-movements?productId=${beer.id}`).set(auth(admin));
            expect(beerOnly.body.data.map((m: { balanceAfter: number }) => m.balanceAfter)).toEqual([11, 9]);

            const byType = await request(app).get('/stock-movements?type=ORDER_PLACED').set(auth(admin));
            expect(byType.body.data).toEqual([]);
        });

        it('filtra pelo dia no fuso da loja', async () => {
            const admin = await createAdmin();
            const product = await createProduct({ stock: 10 });
            const late = await StockMovement.create({
                productId: product.id, type: 'MANUAL_ADJUSTMENT', quantity: 1, balanceAfter: 11, reason: 'Tarde', origin: 'API',
            });
            // 01:30 UTC do dia 11 ainda e dia 10 em Sao Paulo.
            await StockMovement.update({ createdAt: new Date('2026-12-11T01:30:00Z') }, { where: { id: late.id }, silent: true });

            const day10 = await request(app).get('/stock-movements?from=2026-12-10&to=2026-12-10').set(auth(admin));
            expect(day10.body.data.map((m: { reason: string }) => m.reason)).toEqual(['Tarde']);

            const day11 = await request(app).get('/stock-movements?from=2026-12-11&to=2026-12-11').set(auth(admin));
            expect(day11.body.data).toEqual([]);
        });

        it('valida os filtros', async () => {
            const admin = await createAdmin();
            const res = await request(app).get('/stock-movements?type=SOMETHING&productId=abc').set(auth(admin));
            expect(res.status).toBe(422);
        });
    });

    describe('cadastro de produto', () => {

        it('produto novo com estoque ganha o saldo inicial; sem estoque, nada', async () => {
            const admin = await createAdmin();

            const withStock = await request(app).post('/products').set(auth(admin)).send({ name: 'Cerveja', price: 10, stock: '7' });
            expect(withStock.status).toBe(201);
            expect(withStock.body.stock).toBe(7);
            const [initial] = await movementsOf(withStock.body.id);
            expect(initial).toMatchObject({ type: 'INITIAL_BALANCE', quantity: 7, balanceAfter: 7, createdBy: admin.id });

            const empty = await request(app).post('/products').set(auth(admin)).send({ name: 'Gelo', price: 10 });
            expect(empty.status).toBe(201);
            expect(await movementsOf(empty.body.id)).toHaveLength(0);
        });

        it('estoque trocado no formulario vira ajuste manual com a diferenca', async () => {
            const admin = await createAdmin();
            const product = await createProduct({ stock: 10 });

            const res = await request(app).put(`/products/${product.id}`).set(auth(admin)).send({ name: 'Novo nome', stock: 6 });
            expect(res.status).toBe(200);
            expect(res.body.stock).toBe(6);
            expect(res.body.name).toBe('Novo nome');

            const [movement] = await movementsOf(product.id);
            expect(movement).toMatchObject({
                type: 'MANUAL_ADJUSTMENT',
                quantity: -4,
                balanceAfter: 6,
                reason: PRODUCT_FORM_ADJUSTMENT_REASON,
                createdBy: admin.id,
            });
        });

        it('edicao sem mudar o estoque nao grava movimentacao', async () => {
            const admin = await createAdmin();
            const product = await createProduct({ stock: 10 });

            await request(app).put(`/products/${product.id}`).set(auth(admin)).send({ price: 12, stock: 10 });
            expect(await StockMovement.count()).toBe(0);
        });

        it('produto com movimentacao nao se exclui', async () => {
            const admin = await createAdmin();
            const product = await createProduct({ stock: 10 });
            await adjust(admin, { productId: product.id, quantity: 1, reason: 'Contagem' });

            const res = await request(app).delete(`/products/${product.id}`).set(auth(admin));
            expect(res.status).toBe(409);
            expect(await Product.count()).toBe(1);
        });
    });

    describe('importacao do PDV', () => {

        it('produto novo ganha o saldo inicial e a reimportacao grava a diferenca', async () => {
            await importCsv(false, '50;CERVEJA ORIGINAL 600ML;SEM GTIN;CERVEJA;50;5,00;12,90;10,00;00;Não;Não');
            const product = await Product.findOne({ where: { pdvCode: '50' } });

            await importCsv(false, '50;CERVEJA ORIGINAL 600ML;SEM GTIN;CERVEJA;50;5,00;12,90;4,00;00;Não;Não');
            // Mesmo estoque: nada novo no extrato.
            await importCsv(false, '50;CERVEJA ORIGINAL 600ML;SEM GTIN;CERVEJA;50;5,00;13,50;4,00;00;Não;Não');

            const movements = await movementsOf(product!.id);
            expect(movements.map((m) => [m.type, m.quantity, m.balanceAfter, m.createdBy])).toEqual([
                ['INITIAL_BALANCE', 10, 10, null],
                ['PDV_IMPORT', -6, 4, null],
            ]);
        });

        it('produto novo zerado nao ganha movimentacao', async () => {
            await importCsv(false, '60;GELO 3KG;SEM GTIN;GELO;60;5,00;14,00;0,00;00;Não;Não');
            expect(await StockMovement.count()).toBe(0);
        });

        it('simulando, nao grava movimentacao', async () => {
            await importCsv(false, '70;SUCO 300 ML;SEM GTIN;SUCO;70;2,00;5,00;3,00;00;Não;Não');
            await importCsv(true, '70;SUCO 300 ML;SEM GTIN;SUCO;70;2,00;5,00;9,00;00;Não;Não');

            expect(await StockMovement.count()).toBe(1);
            const product = await Product.findOne({ where: { pdvCode: '70' } });
            expect(product!.stock).toBe(3);
        });
    });
});
