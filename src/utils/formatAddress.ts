import { DeliveryAddress } from '../services/delivery/routingProvider';

// Tamanho da coluna pedidos.enderecoEntrega (VARCHAR 255).
export const MAX_ADDRESS_LENGTH = 255;

// Endereco estruturado em uma linha, como fica gravado no pedido.
export function formatAddress(address: DeliveryAddress): string {
    const street = [`${address.street}, ${address.number}`, address.complement].filter(Boolean).join(' - ');
    const place = [address.neighborhood, `${address.city}/${address.state}`].filter(Boolean).join(', ');

    return [street, place, address.zipCode && `CEP ${address.zipCode}`].filter(Boolean).join(', ');
}
