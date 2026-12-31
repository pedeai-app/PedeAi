// Devolucao de venda do balcao (PDV). Viajam na sincronizacao: so se acrescenta valor.

// Para onde vai o que voltou.
export enum ReturnDestination {
    STOCK = 'STOCK',
    LOSS = 'LOSS',
}

// Como o cliente recebe de volta. CARD_REVERSAL e o estorno na maquininha; PIX e so o
// pedido, o administrador transfere depois com os dados guardados.
export enum RefundType {
    CASH = 'CASH',
    CARD_REVERSAL = 'CARD_REVERSAL',
    PIX = 'PIX',
}
