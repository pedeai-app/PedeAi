// Valores iguais aos do PDV (CHECK de formas_pagamento no SQLite), porque viajam
// na sincronizacao.
export enum PaymentBaseType {
    CASH = 'CASH',
    PIX = 'PIX',
    DEBIT = 'DEBIT',
    CREDIT = 'CREDIT',
}

// Como o prazo de recebimento e contado: dias uteis pulam fim de semana e feriado.
export enum SettlementTermUnit {
    BUSINESS_DAYS = 'BUSINESS_DAYS',
    CALENDAR_DAYS = 'CALENDAR_DAYS',
}

// Onde a forma de pagamento aparece: balcao (PDV), site ou os dois.
export enum PaymentAvailability {
    COUNTER = 'COUNTER',
    ONLINE = 'ONLINE',
    BOTH = 'BOTH',
}
