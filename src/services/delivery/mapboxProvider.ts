import { Coordinates, DeliveryAddress, ReverseAddress, RoutingProvider } from './routingProvider';

const BASE_URL = 'https://api.mapbox.com';
const TIMEOUT_MS = 5000;

// Usa o geocoding temporario: nada do que sai daqui pode ser guardado (termos do Mapbox).
class MapboxProvider implements RoutingProvider {

    async geocode(address: DeliveryAddress): Promise<Coordinates | null> {
        const query = [
            `${address.street}, ${address.number}`,
            address.neighborhood,
            `${address.city} - ${address.state}`,
            address.zipCode,
        ].filter(Boolean).join(', ');

        // types: um resultado so de cidade ou bairro daria um frete errado.
        const data = await this.get('/search/geocode/v6/forward', {
            q: query,
            country: 'br',
            types: 'address,street',
            limit: '1',
        });
        const point = data.features?.[0]?.geometry?.coordinates;

        return point ? { longitude: point[0], latitude: point[1] } : null;
    }

    async reverseGeocode({ latitude, longitude }: Coordinates): Promise<ReverseAddress | null> {
        const data = await this.get('/search/geocode/v6/reverse', {
            latitude: String(latitude),
            longitude: String(longitude),
            country: 'br',
            types: 'address,street',
            limit: '1',
        });
        const properties = data.features?.[0]?.properties;
        const context = properties?.context;
        if (!context) return null;
        // O Mapbox manda "80010-000" ou so o prefixo; a cotacao espera 8 digitos.
        const zipCode = String(context.postcode?.name ?? '').replace(/\D/g, '');

        return {
            // Quando o resultado e a propria rua, o nome vem em properties.name.
            street: context.street?.name ?? (properties.feature_type === 'street' ? properties.name : undefined),
            neighborhood: context.neighborhood?.name,
            city: context.place?.name,
            state: context.region?.region_code,
            zipCode: zipCode.length === 8 ? zipCode : undefined,
        };
    }

    async distanceKm(origin: Coordinates, destination: Coordinates): Promise<number | null> {
        const points = [origin, destination].map((p) => `${p.longitude},${p.latitude}`).join(';');
        const data = await this.get(`/directions/v5/mapbox/driving/${points}`, { overview: 'false' });
        const meters = data.routes?.[0]?.distance;

        return typeof meters === 'number' ? Math.round(meters / 10) / 100 : null;
    }

    private async get(path: string, params: Record<string, string>): Promise<any> {
        const token = process.env.MAPBOX_ACCESS_TOKEN;
        if (!token) {
            throw new Error('MAPBOX_ACCESS_TOKEN nao configurado.');
        }

        const query = new URLSearchParams({ ...params, access_token: token });
        const response = await fetch(`${BASE_URL}${path}?${query}`, {
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });

        // Sem a URL na mensagem: ela leva o token e vai parar no log.
        if (!response.ok) {
            throw new Error(`Mapbox respondeu ${response.status}.`);
        }

        return response.json();
    }
}

export default new MapboxProvider();
