import request from 'supertest';
import app from '../../src/app';
import { Customer } from '../../src/models/Customer';
import { Product } from '../../src/models/Product';
import { StockMovement } from '../../src/models/StockMovement';
import { UserPermission } from '../../src/models/UserPermission';
import { MAX_STOCK } from '../../src/utils/stockLimits';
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

        it('recusa passar do teto do estoque', async () => {
            const admin = await createAdmin();
            const product = await createProduct({ name: 'Gelo 3kg', stock: MAX_STOCK - 5 });

            const res = await adjust(admin, { productId: product.id, quantity: 6, reason: 'Contagem' });

            expect(res.status).toBe(409);
            expect(res.body.message).toBe(`O estoque de "Gelo 3kg" passaria de ${MAX_STOCK}: tem ${MAX_STOCK - 5}.`);
            expect((await adjust(admin, { productId: product.id, quantity: 5, reason: 'Contagem' })).status).toBe(201);
        });

        it('saida de um estoque ja acima do teto (vindo do PDV) passa: e a correcao', async () => {
            const admin = await createAdmin();
            const product = await createProduct({ stock: MAX_STOCK + 500 });

            const res = await adjust(admin, { productId: product.id, quantity: -100, reason: 'Contagem' });

            expect(res.status).toBe(201);
            expect(res.body.balanceAfter).toBe(MAX_STOCK + 400);
        });

        it('valida array e teto da quantidade', async () => {
            const admin = await createAdmin();
            const product = await createProduct();

            const asArray = await adjust(admin, { productId: [product.id, 2], quantity: [1, 2], reason: 'Contagem' });
            expect(asArray.status).toBe(422);
            expect(asArray.body.errors.map((e: { mensagem: string }) => e.mensagem).sort()).toEqual([
                'A quantidade deve ser um único número.',
                'Informe um único produto.',
            ]);

            const tooBig = await adjust(admin, { productId: product.id, quantity: MAX_STOCK + 1, reason: 'Contagem' });
            expect(tooBig.status).toBe(422);
        });

        it('dois ajustes ao mesmo tempo disputando as ultimas unidades: um passa, o outro recebe 409', async () => {
            const admin = await createAdmin();
            const product = await createProduct({ stock: 3 });

            const results = await Promise.all([
                adjust(admin, { productId: product.id, quantity: -2, reason: 'Quebra' }),
                adjust(admin, { productId: product.id, quantity: -2, reason: 'Quebra' }),
            ]);

            expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
            await product.reload();
            expect(product.stock).toBe(1);
            expect(await StockMovement.count()).toBe(1);
        });

        it('ajustes validos em paralelo somam sem perder nenhum e com saldos encadeados', async () => {
            const admin = await createAdmin();
            const product = await createProduct({ stock: 10 });

            const results = await Promise.all(
                [1, 2, 3, 4].map((quantity) => adjust(admin, { productId: product.id, quantity, reason: 'Contagem' })),
            );

            expect(results.every((r) => r.status === 201)).toBe(true);
            await product.reload();
            expect(product.stock).toBe(20);
            // Em ordem de saldo, cada um e o anterior mais a quantidade daquele ajuste:
            // nenhum foi calculado sobre um valor velho.
            const movements = (await movementsOf(product.id)).sort((a, b) => a.balanceAfter - b.balanceAfter);
            let previous = 10;
            for (const movement of movements) {
                expect(movement.balanceAfter - movement.quantity).toBe(previous);
                previous = movement.balanceAfter;
            }
            expect(previous).toBe(20);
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
            // Instantes distintos: no mesmo milissegundo o desempate seria pelo UUID, aleatorio.
            for (const [reason, at] of [['Primeiro', '2026-12-10T12:00:00Z'], ['Segundo', '2026-12-10T12:01:00Z'], ['Terceiro', '2026-12-10T12:02:00Z']]) {
                await StockMovement.update({ createdAt: new Date(at) }, { where: { reason }, silent: true });
            }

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

        it('no mesmo instante, a gravada por ultimo fica em cima, qualquer que seja o id', async () => {
            const admin = await createAdmin();
            const product = await createProduct({ stock: 10 });
            const instant = new Date('2026-12-20T15:00:00Z');
            // Ids na ordem contraria a da gravacao: so a sequencia pode acertar.
            const ids = ['ffffffff-ffff-4fff-bfff-ffffffffffff', '00000000-0000-4000-8000-000000000000'];
            for (const [index, id] of ids.entries()) {
                await StockMovement.create({
                    id, productId: product.id, type: 'MANUAL_ADJUSTMENT', quantity: 1, balanceAfter: 11 + index,
                    reason: `Ajuste ${index + 1}`, origin: 'API',
                });
            }
            await StockMovement.update({ createdAt: instant }, { where: { productId: product.id }, silent: true });

            const res = await request(app).get(`/stock-movements?productId=${product.id}`).set(auth(admin));
            expect(res.body.data.map((m: { reason: string }) => m.reason)).toEqual(['Ajuste 2', 'Ajuste 1']);
        });

        it('exige sessao e MANAGE_REGISTRATIONS; token de API so le', async () => {
            expect((await request(app).get('/stock-movements')).status).toBe(401);

            const cashier = await createCashier();
            expect((await request(app).get('/stock-movements').set(auth(cashier))).status).toBe(403);
            expect((await request(app).get('/stock-movements').set(auth(await createCustomer()))).status).toBe(403);

            const admin = await createAdmin();
            await UserPermission.create({ userId: cashier.id, permission: Permission.MANAGE_REGISTRATIONS, grantedBy: admin.id });
            expect((await request(app).get('/stock-movements').set(auth(cashier))).status).toBe(200);

            const issued = await request(app).post('/api-tokens').set(auth(admin)).send({ name: 'MCP' });
            expect(issued.status).toBe(201);
            const apiToken = { Authorization: `Bearer ${issued.body.token}` };
            expect((await request(app).get('/stock-movements').set(apiToken)).status).toBe(200);

            const product = await createProduct();
            const write = await request(app)
                .post('/stock-movements/adjustments')
                .set(apiToken)
                .send({ productId: product.id, quantity: 1, reason: 'Contagem' });
            expect(write.status).toBe(403);
            expect(await StockMovement.count()).toBe(0);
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

        it('recusa estoque em array ou acima do teto no cadastro e na edicao', async () => {
            const admin = await createAdmin();
            const product = await createProduct({ stock: 10 });

            const asArray = await request(app).post('/products').set(auth(admin)).send({ name: 'Cerveja', price: 10, stock: [1, 2] });
            expect(asArray.status).toBe(422);
            expect(asArray.body.errors.map((e: { mensagem: string }) => e.mensagem)).toEqual(['O estoque deve ser um único número.']);

            const tooBig = await request(app).put(`/products/${product.id}`).set(auth(admin)).send({ stock: MAX_STOCK + 1 });
            expect(tooBig.status).toBe(422);
            expect(tooBig.body.errors.map((e: { mensagem: string }) => e.mensagem)).toEqual([`O estoque deve ser um número inteiro de 0 a ${MAX_STOCK}.`]);

            await product.reload();
            expect(product.stock).toBe(10);
            expect(await StockMovement.count()).toBe(0);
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
