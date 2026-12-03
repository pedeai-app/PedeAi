import request from 'supertest';
import app from '../src/app';
import { calculateDeliveryFee } from '../src/services/delivery/deliveryFee';
import mapboxProvider from '../src/services/delivery/mapboxProvider';

const rules = { baseFee: 5, baseRadiusKm: 1, feePerKm: 2, roundingStep: 0.5 };

describe('Cálculo do frete', () => {
    it.each([
        [0.8, 5],
        [1, 5],
        [2.3, 8],
        [2.25, 7.5],
        [2.26, 8],
    ])('cobra %p km por R$ %p', (distanceKm, fee) => {
        expect(calculateDeliveryFee(distanceKm, rules)).toBe(fee);
    });

    it('nao sobe um degrau por erro de ponto flutuante', () => {
        expect(calculateDeliveryFee(1.1, { ...rules, baseFee: 0.1, feePerKm: 2, roundingStep: 0.1 })).toBe(0.3);
    });
});

describe('Adaptador do Mapbox', () => {
    const origin = { latitude: -25.4, longitude: -49.2 };
    const respond = (body: unknown, status = 200) =>
        jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify(body), { status }));

    beforeEach(() => {
        process.env.MAPBOX_ACCESS_TOKEN = 'token-secreto';
    });

    afterEach(() => {
        delete process.env.MAPBOX_ACCESS_TOKEN;
        jest.restoreAllMocks();
    });

    it('converte a distancia da rota para km', async () => {
        const fetch = respond({ routes: [{ distance: 2304 }] });

        expect(await mapboxProvider.distanceKm(origin, { latitude: -25.41, longitude: -49.21 })).toBe(2.3);
        expect(String(fetch.mock.calls[0][0])).toContain('/driving/-49.2,-25.4;-49.21,-25.41?');
    });

    it('le a coordenada do endereco e devolve null quando nao acha', async () => {
        const address = { street: 'Rua A', number: '10', city: 'Curitiba', state: 'PR' };
        respond({ features: [{ geometry: { coordinates: [-49.3, -25.5] } }] });
        expect(await mapboxProvider.geocode(address)).toEqual({ latitude: -25.5, longitude: -49.3 });

        respond({ features: [] });
        expect(await mapboxProvider.geocode(address)).toBeNull();
    });

    it('preenche o endereco pelo GPS, com o CEP so em digitos', async () => {
        const context = {
            street: { name: 'Rua A' }, neighborhood: { name: 'Centro' }, place: { name: 'Curitiba' },
            region: { region_code: 'PR' }, postcode: { name: '80010-000' },
        };
        const fetch = respond({ features: [{ properties: { feature_type: 'address', context } }] });

        expect(await mapboxProvider.reverseGeocode(origin)).toEqual({
            street: 'Rua A', neighborhood: 'Centro', city: 'Curitiba', state: 'PR', zipCode: '80010000',
        });
        const url = String(fetch.mock.calls[0][0]);
        expect(url).toContain('/search/geocode/v6/reverse?latitude=-25.4&longitude=-49.2');
        expect(url).toContain('types=address%2Cstreet');
    });

    it('usa o nome do resultado quando ele e a propria rua e descarta CEP incompleto', async () => {
        respond({ features: [{ properties: { feature_type: 'street', name: 'Rua B', context: { postcode: { name: '80010' } } } }] });

        const address = await mapboxProvider.reverseGeocode(origin);

        expect(address?.street).toBe('Rua B');
        expect(address?.zipCode).toBeUndefined();
    });

    it('devolve null quando o GPS nao acha endereco', async () => {
        respond({ features: [] });

        expect(await mapboxProvider.reverseGeocode(origin)).toBeNull();
    });

    it('falha sem token e nao poe o token na mensagem de erro', async () => {
        respond({}, 401);
        await expect(mapboxProvider.distanceKm(origin, origin)).rejects.toThrow(/^Mapbox respondeu 401\.$/);

        delete process.env.MAPBOX_ACCESS_TOKEN;
        await expect(mapboxProvider.distanceKm(origin, origin)).rejects.toThrow('nao configurado');
    });
});

describe('Entrada da entrega', () => {
    const coords = { latitude: -25.4, longitude: -49.2 };
    const address = { street: 'Rua A', number: '10', city: 'Curitiba', state: 'PR' };

    it.each([
        ['subtotal em lista', { subtotal: [1, 2], coords }],
        ['coordenada em lista vazia', { subtotal: 50, coords: { latitude: [], longitude: [] } }],
        ['rua em lista', { subtotal: 50, address: { ...address, street: ['a', 'b'] } }],
        ['CEP numerico', { subtotal: 50, address: { ...address, zipCode: 80010000 } }],
        ['bairro numerico', { subtotal: 50, address: { ...address, neighborhood: 123 } }],
    ])('recusa %s com mensagem em portugues', async (_caso, body) => {
        const res = await request(app).post('/delivery/quote').send(body);

        expect(res.status).toBe(422);
        expect(res.body.errors.map((e: { mensagem: string }) => e.mensagem)).not.toContain('Invalid value');
    });

    it('recusa localizacao em lista no GPS', async () => {
        const res = await request(app).post('/delivery/reverse-geocode').send({ latitude: [], longitude: [] });

        expect(res.status).toBe(422);
    });
});
