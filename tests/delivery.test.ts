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

    it('falha sem token e nao poe o token na mensagem de erro', async () => {
        respond({}, 401);
        await expect(mapboxProvider.distanceKm(origin, origin)).rejects.toThrow(/^Mapbox respondeu 401\.$/);

        delete process.env.MAPBOX_ACCESS_TOKEN;
        await expect(mapboxProvider.distanceKm(origin, origin)).rejects.toThrow('nao configurado');
    });
});
