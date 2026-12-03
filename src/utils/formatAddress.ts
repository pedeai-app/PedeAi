import { DeliveryAddress } from '../services/delivery/routingProvider';

// Tamanho da coluna pedidos.enderecoEntrega (VARCHAR 255).
export const MAX_ADDRESS_LENGTH = 255;

// Endereco estruturado em uma linha, como fica gravado no pedido.
export function formatAddress(address: DeliveryAddress): string {
    const street = [`${address.street}, ${address.number}`, address.complement].filter(Boolean).join(' - ');
    const place = [address.neighborhood, `${address.city}/${address.state}`].filter(Boolean).join(', ');

    return [street, place, address.zipCode && `CEP ${address.zipCode}`].filter(Boolean).join(', ');
}

// Para validator: as cadeias rodam em paralelo, entao o trim das outras pode nao ter
// acontecido ainda. Cada parte cabe no seu limite, mas a linha inteira precisa caber na coluna.
export function fitsAddressColumn(address: unknown): boolean {
    if (!address || typeof address !== 'object') return true;
    const trimmed = Object.fromEntries(
        Object.entries(address).map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value]),
    ) as unknown as DeliveryAddress;

    return formatAddress(trimmed).length <= MAX_ADDRESS_LENGTH;
}

export const ADDRESS_TOO_LONG =
    `O endereço completo deve ter até ${MAX_ADDRESS_LENGTH} caracteres. Abrevie a rua ou o complemento.`;
