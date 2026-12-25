import request from 'supertest';
import app from '../../src/app';
import deliveryService from '../../src/services/deliveryService';
import mapboxProvider from '../../src/services/delivery/mapboxProvider';
import { Order } from '../../src/models/Order';
import { checkoutLimiter } from '../../src/middlewares/rateLimiter';
import { createAdmin, createCartWith, createCustomer, createProduct, tokenFor } from './helpers/factories';

const config = {
    originAddress: 'Rua da Loja, 1',
    originLatitude: -25.4284,
    originLongitude: -49.2733,
    baseFee: 5,
    baseRadiusKm: 1,
    feePerKm: 2,
    roundingStep: 0.5,
    minOrderAmount: 30,
    maxRadiusKm: null,
    freeDeliveryAbove: null,
    active: true,
};
const deliveryAddress = {
    street: 'Rua das Flores', number: '123', complement: 'ap 4', neighborhood: 'Centro',
    city: 'Curitiba', state: 'PR', zipCode: '80010000',
};

describe('Entrega no fechamento do pedido (com banco, mapa simulado)', () => {
    let distance: jest.SpyInstance;
    let geocode: jest.SpyInstance;

    beforeEach(() => {
        geocode = jest.spyOn(mapboxProvider, 'geocode').mockResolvedValue({ latitude: -25.45, longitude: -49.3 });
        distance = jest.spyOn(mapboxProvider, 'distanceKm').mockResolvedValue(2.3);
    });

    afterEach(() => jest.restoreAllMocks());

    async function configure(extra: object = {}) {
        const admin = await createAdmin();
        await deliveryService.saveConfig({ ...config, ...extra }, admin.id);
    }

    // Carrinho com R$ 40 em produtos, acima do pedido minimo.
    async function checkout(body: object, price = 20) {
        const customer = await createCustomer({ address: 'Rua do Cadastro, 9' });
        const product = await createProduct({ price, stock: 10 });
        await createCartWith(customer, product, 2);

        return request(app).post('/orders/checkout')
            .set('Authorization', `Bearer ${tokenFor(customer)}`).send(body);
    }

    it('calcula o frete pelo endereco e grava o retrato no pedido', async () => {
        await configure();

        const res = await checkout({ deliveryType: 'DELIVERY', deliveryAddress, deliveryFee: 0 });

        expect(res.status).toBe(201);
        const order = await Order.findByPk(res.body.id);
        expect(order!.deliveryType).toBe('DELIVERY');
        expect(Number(order!.productsSubtotal)).toBe(40);
        // O deliveryFee enviado pelo cliente e ignorado.
        expect(Number(order!.deliveryFee)).toBe(8);
        expect(Number(order!.totalAmount)).toBe(48);
        expect(order!.deliveryAddress).toBe('Rua das Flores, 123 - ap 4, Centro, Curitiba/PR, CEP 80010000');
    });

    it('retirada nao cobra frete nem consulta o mapa', async () => {
        await configure();

        const res = await checkout({ deliveryType: 'PICKUP', deliveryAddress }, 5);

        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({ deliveryType: 'PICKUP', deliveryAddress: 'Retirada na loja' });
        expect(Number(res.body.deliveryFee)).toBe(0);
        expect(Number(res.body.totalAmount)).toBe(10);
        expect(geocode).not.toHaveBeenCalled();
    });

    it('recusa entrega abaixo do pedido minimo, fora do raio ou desligada', async () => {
        await configure();
        const below = await checkout({ deliveryType: 'DELIVERY', deliveryAddress }, 10);
        expect(below.status).toBe(400);
        expect(below.body.message).toContain('Faltam R$ 10,00');
        // Abaixo do minimo nem consulta o mapa: a recusa nao gasta cota.
        expect(geocode).not.toHaveBeenCalled();

        await configure({ maxRadiusKm: 2 });
        expect((await checkout({ deliveryAddress })).body.message).toContain('fora da área de entrega');

        await configure({ active: false });
        expect((await checkout({ deliveryAddress })).body.message).toContain('desligada');
        expect(await Order.count()).toBe(0);
    });

    it('deixa o frete a combinar quando o mapa falha, sem travar a venda', async () => {
        await configure();
        jest.spyOn(console, 'error').mockImplementation(() => {});
        distance.mockRejectedValueOnce(new Error('fora do ar'));

        const res = await checkout({ deliveryAddress });

        expect(res.status).toBe(201);
        expect(res.body.deliveryFee).toBeNull();
        expect(Number(res.body.totalAmount)).toBe(40);
    });

    it('sem endereco estruturado, usa o do cadastro com o frete a combinar', async () => {
        await configure();

        const res = await checkout({});

        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({ deliveryType: 'DELIVERY', deliveryAddress: 'Rua do Cadastro, 9', deliveryFee: null });
        expect(geocode).not.toHaveBeenCalled();
    });

    it('recusa tipo de entrega e endereco invalidos', async () => {
        expect((await checkout({ deliveryType: 'DRONE' })).status).toBe(422);
        expect((await checkout({ deliveryType: ['PICKUP'] })).status).toBe(422);
        expect((await checkout({ deliveryAddress: { street: 'Rua A' } })).status).toBe(422);
        expect((await checkout({ deliveryAddress: { ...deliveryAddress, zipCode: '80010-000' } })).status).toBe(422);
    });

    it('recusa endereco que nao cabe no pedido, antes de consultar o mapa', async () => {
        await configure();
        const long = { ...deliveryAddress, street: 'R'.repeat(150), complement: 'C'.repeat(100) };

        const res = await checkout({ deliveryAddress: long });

        expect(res.status).toBe(422);
        expect(geocode).not.toHaveBeenCalled();
    });

    it('pedido exatamente no minimo calcula o frete, sem erro de ponto flutuante', async () => {
        // 100 x 0,29 da 28.999999999999996 em ponto flutuante.
        await configure({ minOrderAmount: 29 });
        const customer = await createCustomer();
        await createCartWith(customer, await createProduct({ price: 0.29, stock: 100 }), 100);

        const res = await request(app).post('/orders/checkout')
            .set('Authorization', `Bearer ${tokenFor(customer)}`).send({ deliveryAddress });

        expect(res.status).toBe(201);
        expect(Number(res.body.deliveryFee)).toBe(8);
        expect(geocode).toHaveBeenCalled();
    });

    // O preco normal (R$ 40) passaria do minimo; o que o cliente paga (R$ 20), nao.
    it('pedido minimo conta o preco da promocao, e a recusa nao consulta o mapa', async () => {
        await configure();
        const customer = await createCustomer();
        await createCartWith(customer, await createProduct({ price: 20, promotionalPrice: 10 }), 2);

        const res = await request(app).post('/orders/checkout')
            .set('Authorization', `Bearer ${tokenFor(customer)}`).send({ deliveryType: 'DELIVERY', deliveryAddress });

        expect(res.status).toBe(400);
        expect(res.body.message).toContain('Faltam R$ 10,00');
        expect(geocode).not.toHaveBeenCalled();
        expect(distance).not.toHaveBeenCalled();
    });

    it('confere o tamanho do endereco depois de tirar os espacos', async () => {
        await configure();
        const padding = ' '.repeat(60);
        const padded = { ...deliveryAddress, street: `${padding}${'R'.repeat(150)}${padding}`, complement: 'C'.repeat(50) };

        expect((await checkout({ deliveryAddress: padded })).status).toBe(201);
    });

    it('limita as tentativas de fechar o pedido por cliente', async () => {
        const customer = await createCustomer();
        const send = () => request(app).post('/orders/checkout')
            .set('Authorization', `Bearer ${tokenFor(customer)}`).send({ deliveryType: 'DRONE' });
        // O banco reinicia os ids a cada teste: o mesmo id ja somou tentativas antes.
        await checkoutLimiter.resetKey(`customer:${customer.id}`);

        for (let i = 0; i < 20; i++) {
            expect((await send()).status).toBe(422);
        }
        expect((await send()).status).toBe(429);
    });
});
