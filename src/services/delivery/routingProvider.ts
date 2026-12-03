export interface Coordinates {
    latitude: number;
    longitude: number;
}

export interface DeliveryAddress {
    street: string;
    number: string;
    // So vai para o texto do pedido; o mapa nao usa.
    complement?: string;
    neighborhood?: string;
    city: string;
    state: string;
    zipCode?: string;
}

// O que o GPS permite preencher; numero e complemento a pessoa confirma.
export type ReverseAddress = Partial<Omit<DeliveryAddress, 'number'>>;

// Fronteira com o servico de mapas, para trocar de fornecedor sem mexer na regra.
// Devolve null quando o lugar nao e encontrado e lanca quando o servico falha.
export interface RoutingProvider {
    geocode(address: DeliveryAddress): Promise<Coordinates | null>;
    reverseGeocode(coordinates: Coordinates): Promise<ReverseAddress | null>;
    distanceKm(origin: Coordinates, destination: Coordinates): Promise<number | null>;
}
