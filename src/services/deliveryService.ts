import { sequelize } from '../config/database';
import { DELIVERY_CONFIG_ID, DeliveryConfig } from '../models/DeliveryConfig';
import { AuditAction } from '../enum/AuditAction';
import auditLogService from './auditLogService';
import mapboxProvider from './delivery/mapboxProvider';
import { calculateDeliveryFee } from './delivery/deliveryFee';
import { Coordinates, DeliveryAddress, ReverseAddress } from './delivery/routingProvider';

const CONFIG_FIELDS = [
    'originAddress', 'originLatitude', 'originLongitude', 'baseFee', 'baseRadiusKm',
    'feePerKm', 'roundingStep', 'minOrderAmount', 'maxRadiusKm', 'freeDeliveryAbove', 'active',
] as const;

export type DeliveryConfigData = Pick<DeliveryConfig, (typeof CONFIG_FIELDS)[number]>;

export interface QuoteInput {
    subtotal: number;
    address?: DeliveryAddress;
    coords?: Coordinates;
}

export type QuoteReason =
    | 'NOT_CONFIGURED'
    | 'DELIVERY_DISABLED'
    | 'BELOW_MINIMUM'
    | 'OUT_OF_RANGE'
    | 'ADDRESS_NOT_FOUND'
    | 'PROVIDER_UNAVAILABLE';

export interface Quote {
    eligible: boolean;
    minOrderAmount: number | null;
    missingAmount: number;
    distanceKm: number | null;
    // Nulo = a combinar com a loja; zero = entrega gratis.
    deliveryFee: number | null;
    fallbackToWhatsapp: boolean;
    reason: QuoteReason | null;
}

export type Route =
    | { distanceKm: number; failure: null }
    | { distanceKm: null; failure: 'ADDRESS_NOT_FOUND' | 'PROVIDER_UNAVAILABLE' };

export class RoutingUnavailableError extends Error {
    constructor() {
        super('Não foi possível consultar o mapa agora.');
    }
}

function toData(config: DeliveryConfig): DeliveryConfigData {
    return Object.fromEntries(CONFIG_FIELDS.map((field) => [field, config[field]])) as DeliveryConfigData;
}

class DeliveryService {

    private provider = mapboxProvider;

    async getConfig(): Promise<DeliveryConfigData | null> {
        const config = await DeliveryConfig.findByPk(DELIVERY_CONFIG_ID);

        return config ? toData(config) : null;
    }

    // Substitui a configuracao inteira; o log guarda o antes e o depois.
    async saveConfig(data: DeliveryConfigData, adminId: number): Promise<DeliveryConfigData> {
        return sequelize.transaction(async (transaction) => {
            const current = await DeliveryConfig.findByPk(DELIVERY_CONFIG_ID, {
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            const before = current ? toData(current) : null;
            // So os campos conhecidos: o corpo da requisicao nao escolhe o id.
            const values = {
                ...Object.fromEntries(CONFIG_FIELDS.map((field) => [field, data[field]])),
                maxRadiusKm: data.maxRadiusKm ?? null,
                freeDeliveryAbove: data.freeDeliveryAbove ?? null,
                active: data.active ?? true,
            };

            const saved = current
                ? await current.update(values, { transaction, fields: [...CONFIG_FIELDS] })
                : await DeliveryConfig.create(
                    { id: DELIVERY_CONFIG_ID, ...values },
                    { transaction, fields: ['id', ...CONFIG_FIELDS] },
                );
            await saved.reload({ transaction });
            const after = toData(saved);

            await auditLogService.record({
                action: AuditAction.DELIVERY_CONFIG_CHANGED,
                createdBy: adminId,
                details: { before, after },
            }, transaction);

            return after;
        });
    }

    async quote({ subtotal, address, coords }: QuoteInput): Promise<Quote> {
        const config = await this.getConfig();
        // Sem chance de entrega, nem consulta o mapa: cada chamada gasta cota.
        const worthMeasuring = config?.active && subtotal >= config.minOrderAmount;
        const route = worthMeasuring ? await this.measure(config, address, coords) : null;

        return this.price(config, subtotal, route);
    }

    // Distancia ate o destino. Nao lanca: falha do mapa vira motivo, e o frete fica a combinar.
    // O endereco manda: coordenada do cliente so vale quando nao ha endereco.
    async measure(config: DeliveryConfigData, address?: DeliveryAddress, coords?: Coordinates): Promise<Route> {
        try {
            const destination = address ? await this.provider.geocode(address) : coords ?? null;
            const origin = { latitude: config.originLatitude, longitude: config.originLongitude };
            const distanceKm = destination ? await this.provider.distanceKm(origin, destination) : null;

            return distanceKm === null
                ? { distanceKm: null, failure: 'ADDRESS_NOT_FOUND' }
                : { distanceKm, failure: null };
        } catch (error) {
            console.error('Falha ao calcular a rota:', (error as Error).message);
            return { distanceKm: null, failure: 'PROVIDER_UNAVAILABLE' };
        }
    }

    // Regra do frete sobre uma rota ja medida; sem acesso a rede nem ao banco.
    price(config: DeliveryConfigData | null, subtotal: number, route: Route | null): Quote {
        const quote: Quote = {
            eligible: false,
            minOrderAmount: config?.minOrderAmount ?? null,
            missingAmount: 0,
            distanceKm: null,
            deliveryFee: null,
            fallbackToWhatsapp: false,
            reason: null,
        };

        // Loja ainda sem regra cadastrada: o frete segue combinado na conversa.
        if (!config) {
            return { ...quote, fallbackToWhatsapp: true, reason: 'NOT_CONFIGURED' };
        }
        if (!config.active) {
            return { ...quote, reason: 'DELIVERY_DISABLED' };
        }
        if (subtotal < config.minOrderAmount) {
            const missingAmount = Math.round((config.minOrderAmount - subtotal) * 100) / 100;
            return { ...quote, missingAmount, reason: 'BELOW_MINIMUM' };
        }

        const toBeAgreed = (reason: QuoteReason): Quote =>
            ({ ...quote, eligible: true, fallbackToWhatsapp: true, reason });

        if (!route || route.distanceKm === null) {
            return toBeAgreed(route?.failure ?? 'ADDRESS_NOT_FOUND');
        }
        const { distanceKm } = route;
        if (config.maxRadiusKm !== null && distanceKm > config.maxRadiusKm) {
            return { ...quote, distanceKm, reason: 'OUT_OF_RANGE' };
        }

        const free = config.freeDeliveryAbove !== null && subtotal >= config.freeDeliveryAbove;

        return {
            ...quote,
            eligible: true,
            distanceKm,
            deliveryFee: free ? 0 : calculateDeliveryFee(distanceKm, config),
        };
    }

    async reverseGeocode(coords: Coordinates): Promise<ReverseAddress | null> {
        try {
            return await this.provider.reverseGeocode(coords);
        } catch (error) {
            console.error('Falha ao localizar o endereço:', (error as Error).message);
            throw new RoutingUnavailableError();
        }
    }
}

export default new DeliveryService();
