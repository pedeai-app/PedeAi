import request from 'supertest';
import app from '../../src/app';
import { Order } from '../../src/models/Order';
import deliveryService from '../../src/services/deliveryService';
import mapboxProvider from '../../src/services/delivery/mapboxProvider';
import { PaymentMethod } from '../../src/models/PaymentMethod';
import { Origin } from '../../src/enum/Origin';
import { PaymentAvailability, PaymentBaseType } from '../../src/enum/PaymentMethod';
import { createAdmin, createCartWith, createCustomer, createProduct, tokenFor } from './helpers/factories';

function method(name: string, baseType: PaymentBaseType, extra: Partial<PaymentMethod> = {}) {
    return PaymentMethod.create({ name, baseType, origin: Origin.API, ...extra });
}

// Frete: 5 + (2,3 km - 1) x 2 = 7,60, arredondado para 8,00 no degrau de 0,50.
const deliveryConfig = {
    originAddress: 'Rua da Loja, 1', originLatitude: -25.4284, originLongitude: -49.2733,
    baseFee: 5, baseRadiusKm: 1, feePerKm: 2, roundingStep: 0.5, minOrderAmount: 30,
    maxRadiusKm: null, freeDeliveryAbove: null, active: true,
};
const deliveryAddress = {
    street: 'Rua das Flores', number: '123', neighborhood: 'Centro', city: 'Curitiba', state: 'PR', zipCode: '80010000',
};

// Carrinho de R$ 40 retirado na loja: o frete nao entra na conta do troco.
async function checkout(body: object) {
    const customer = await createCustomer();
    const product = await createProduct({ price: 20, stock: 10 });
    await createCartWith(customer, product, 2);
    return request(app).post('/orders/checkout')
        .set('Authorization', `Bearer ${tokenFor(customer)}`)
        .send({ deliveryType: 'PICKUP', ...body });
}

describe('Forma de pagamento no fechamento do pedido (com banco)', () => {

    it('lista so as formas do site, sem taxa nem prazo, e sem login', async () => {
        await method('Pix', PaymentBaseType.PIX, { availableIn: PaymentAvailability.ONLINE, feePercentage: 1 });
        await method('Dinheiro', PaymentBaseType.CASH);
        await method('Crédito balcão', PaymentBaseType.CREDIT, { availableIn: PaymentAvailability.COUNTER });
        await method('Cheque', PaymentBaseType.CASH, { active: false });

        const res = await request(app).get('/payment-methods/online');

        expect(res.status).toBe(200);
        expect(res.body.map((m: PaymentMethod) => m.name)).toEqual(['Dinheiro', 'Pix']);
        expect(Object.keys(res.body[0]).sort()).toEqual(['baseType', 'id', 'name']);
    });

    it('a lista da gestao continua exigindo login', async () => {
        const res = await request(app).get('/payment-methods');
        expect(res.status).toBe(401);
    });

    it('grava a forma com nome e tipo copiados e o troco em dinheiro', async () => {
        const cash = await method('Dinheiro', PaymentBaseType.CASH);

        const res = await checkout({ paymentMethodId: cash.id, changeFor: 50 });

        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({ paymentMethodId: cash.id, paymentMethodName: 'Dinheiro', paymentBaseType: 'CASH' });
        expect(Number(res.body.changeFor)).toBe(50);

        // Renomear a forma depois nao muda o pedido.
        await cash.update({ name: 'Espécie' });
        const order = await Order.findByPk(res.body.id);
        expect(order!.paymentMethodName).toBe('Dinheiro');
    });

    it('dinheiro sem troco e outra forma sem troco sao aceitos', async () => {
        const cash = await method('Dinheiro', PaymentBaseType.CASH);
        const pix = await method('Pix', PaymentBaseType.PIX);

        const noChange = await checkout({ paymentMethodId: cash.id });
        const withPix = await checkout({ paymentMethodId: pix.id, changeFor: null });

        expect(noChange.status).toBe(201);
        expect(noChange.body.changeFor).toBeNull();
        expect(withPix.status).toBe(201);
        expect(withPix.body.paymentBaseType).toBe('PIX');
    });

    it('com forma do site cadastrada, exige a escolha', async () => {
        await method('Pix', PaymentBaseType.PIX);

        const res = await checkout({});

        expect(res.status).toBe(400);
        expect(res.body.message).toBe('Escolha a forma de pagamento.');
        expect(await Order.count()).toBe(0);
    });

    it('sem nenhuma forma para o site, fecha sem forma como antes', async () => {
        await method('Crédito balcão', PaymentBaseType.CREDIT, { availableIn: PaymentAvailability.COUNTER });

        const res = await checkout({});

        expect(res.status).toBe(201);
        expect(res.body.paymentMethodId).toBeNull();
    });

    it('recusa forma inativa, so de balcao ou inexistente', async () => {
        const inactive = await method('Pix antigo', PaymentBaseType.PIX, { active: false });
        const counter = await method('Débito balcão', PaymentBaseType.DEBIT, { availableIn: PaymentAvailability.COUNTER });

        for (const id of [inactive.id, counter.id, '00000000-0000-4000-8000-000000000000']) {
            const res = await checkout({ paymentMethodId: id });
            expect(res.status).toBe(400);
            expect(res.body.message).toBe('Forma de pagamento indisponível para pedido pelo site.');
        }
        expect(await Order.count()).toBe(0);
    });

    it('recusa troco fora do dinheiro e troco menor que o total', async () => {
        const pix = await method('Pix', PaymentBaseType.PIX);
        const cash = await method('Dinheiro', PaymentBaseType.CASH);

        const withPix = await checkout({ paymentMethodId: pix.id, changeFor: 50 });
        const tooLow = await checkout({ paymentMethodId: cash.id, changeFor: 39.99 });
        const exact = await checkout({ paymentMethodId: cash.id, changeFor: 40 });

        expect(withPix.status).toBe(400);
        expect(withPix.body.message).toBe('Troco só vale para pagamento em dinheiro.');
        expect(tooLow.status).toBe(400);
        expect(tooLow.body.message).toMatch(/igual ou maior que o total \(R\$ 40,00\)/);
        expect(exact.status).toBe(201);
    });

    it('recusa id e troco mal formados na validacao', async () => {
        const badId = await checkout({ paymentMethodId: 'pix' });
        const negative = await checkout({ changeFor: -1 });
        const threeDecimals = await checkout({ changeFor: 50.123 });

        expect(badId.status).toBe(422);
        expect(negative.status).toBe(422);
        expect(threeDecimals.status).toBe(422);
    });

    it('recusa lista no lugar de um valor so', async () => {
        const cash = await method('Dinheiro', PaymentBaseType.CASH);

        for (const body of [
            { paymentMethodId: [cash.id] },
            { paymentMethodId: [] },
            { paymentMethodId: cash.id, changeFor: [50] },
            { paymentMethodId: cash.id, changeFor: [50, 60] },
        ]) {
            const res = await checkout(body);
            expect(res.status).toBe(422);
        }
        expect(await Order.count()).toBe(0);
    });

    it('troco sem forma, numa loja sem forma para o site, e recusado', async () => {
        const res = await checkout({ changeFor: 50 });

        expect(res.status).toBe(400);
        expect(res.body.message).toBe('Troco só vale para pagamento em dinheiro.');
    });

    describe('na entrega', () => {
        let geocode: jest.SpyInstance;

        beforeEach(async () => {
            geocode = jest.spyOn(mapboxProvider, 'geocode').mockResolvedValue({ latitude: -25.45, longitude: -49.3 });
            jest.spyOn(mapboxProvider, 'distanceKm').mockResolvedValue(2.3);
            await deliveryService.saveConfig(deliveryConfig, (await createAdmin()).id);
        });

        afterEach(() => jest.restoreAllMocks());

        const deliver = (body: object) => checkout({ deliveryType: 'DELIVERY', deliveryAddress, ...body });

        it('compara o troco com produtos mais frete', async () => {
            const cash = await method('Dinheiro', PaymentBaseType.CASH);

            const tooLow = await deliver({ paymentMethodId: cash.id, changeFor: 45 });
            const enough = await deliver({ paymentMethodId: cash.id, changeFor: 48 });

            expect(tooLow.status).toBe(400);
            expect(tooLow.body.message).toMatch(/total \(R\$ 48,00\)/);
            expect(enough.status).toBe(201);
            expect(Number(enough.body.totalAmount)).toBe(48);
        });

        it('com frete a combinar, compara so com os produtos', async () => {
            geocode.mockRejectedValue(new Error('mapa fora'));
            const cash = await method('Dinheiro', PaymentBaseType.CASH);

            const res = await deliver({ paymentMethodId: cash.id, changeFor: 40 });

            expect(res.status).toBe(201);
            expect(res.body.deliveryFee).toBeNull();
            expect(Number(res.body.changeFor)).toBe(40);
        });

        it('forma ou troco invalidos recusam sem consultar o mapa', async () => {
            const pix = await method('Pix', PaymentBaseType.PIX);
            const cash = await method('Dinheiro', PaymentBaseType.CASH);

            const missing = await deliver({});
            const changeOnPix = await deliver({ paymentMethodId: pix.id, changeFor: 100 });
            const belowProducts = await deliver({ paymentMethodId: cash.id, changeFor: 30 });

            expect([missing.status, changeOnPix.status, belowProducts.status]).toEqual([400, 400, 400]);
            expect(missing.body.message).toBe('Escolha a forma de pagamento.');
            expect(changeOnPix.body.message).toBe('Troco só vale para pagamento em dinheiro.');
            expect(belowProducts.body.message).toMatch(/total \(R\$ 40,00\)/);
            expect(geocode).not.toHaveBeenCalled();
        });

        it('forma desativada enquanto o mapa respondia recusa o pedido', async () => {
            const cash = await method('Dinheiro', PaymentBaseType.CASH);
            geocode.mockImplementation(async () => {
                await cash.update({ active: false });
                return { latitude: -25.45, longitude: -49.3 };
            });

            const res = await deliver({ paymentMethodId: cash.id });

            expect(res.status).toBe(400);
            expect(res.body.message).toBe('Forma de pagamento indisponível para pedido pelo site.');
            expect(geocode).toHaveBeenCalled();
            expect(await Order.count()).toBe(0);
        });
    });

    it('a forma aparece nos pedidos do cliente e no detalhe da gestao', async () => {
        const cash = await method('Dinheiro', PaymentBaseType.CASH);
        const customer = await createCustomer();
        const product = await createProduct({ price: 20, stock: 10 });
        await createCartWith(customer, product, 1);
        const placed = await request(app).post('/orders/checkout')
            .set('Authorization', `Bearer ${tokenFor(customer)}`)
            .send({ deliveryType: 'PICKUP', paymentMethodId: cash.id, changeFor: 100 });
        const admin = await createAdmin();

        const mine = await request(app).get(`/orders/my-orders/${placed.body.id}`)
            .set('Authorization', `Bearer ${tokenFor(customer)}`);
        const detail = await request(app).get(`/orders/${placed.body.id}`)
            .set('Authorization', `Bearer ${tokenFor(admin)}`);

        for (const res of [mine, detail]) {
            expect(res.status).toBe(200);
            expect(res.body).toMatchObject({ paymentMethodName: 'Dinheiro', paymentBaseType: 'CASH', changeFor: '100.00' });
        }
    });
});
