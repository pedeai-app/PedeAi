export interface FeeRules {
    baseFee: number;
    baseRadiusKm: number;
    feePerKm: number;
    roundingStep: number;
}

// Conta em centavos: em ponto flutuante, 7.5 / 0.5 pode virar 15.000000000000002 e
// o arredondamento para cima cobraria um degrau a mais.
export function calculateDeliveryFee(distanceKm: number, rules: FeeRules): number {
    const extraKm = Math.max(0, distanceKm - rules.baseRadiusKm);
    const rawCents = Math.round(rules.baseFee * 100 + extraKm * rules.feePerKm * 100);
    const stepCents = Math.round(rules.roundingStep * 100);

    return (Math.ceil(rawCents / stepCents) * stepCents) / 100;
}
