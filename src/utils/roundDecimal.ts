// Arredonda para duas casas pela representacao decimal, nao pela binaria: 1.005 * 100
// da 100.49999... em ponto flutuante, e Math.round(1.005 * 100) / 100 devolveria 1.
// Somar 2 ao expoente desloca a virgula no texto, sem multiplicar.
export function roundToTwoDecimals(value: number): number {
    const [mantissa, exponent = '0'] = String(value).split('e');
    const shifted = Math.round(Number(`${mantissa}e${Number(exponent) + 2}`));
    return Number(`${shifted}e-2`);
}
