// Por que o estoque mudou. Viaja na sincronizacao com o PDV: so se acrescenta valor.
export enum StockMovementType {
    // Saldo que o produto ja tinha quando o extrato comecou, ou com que foi cadastrado.
    INITIAL_BALANCE = 'INITIAL_BALANCE',
    ORDER_PLACED = 'ORDER_PLACED',
    ORDER_CANCELLED = 'ORDER_CANCELLED',
    PURCHASE = 'PURCHASE',
    // Contagem, perda, quebra: correcao feita a mao, sempre com motivo.
    MANUAL_ADJUSTMENT = 'MANUAL_ADJUSTMENT',
    // Diferenca trazida pela reimportacao do PDV, que manda no numero do estoque.
    PDV_IMPORT = 'PDV_IMPORT',
    // Venda no balcao, recebida do PDV.
    SALE = 'SALE',
}
