// Teto do estoque de um produto: cabe com folga no INTEGER e barra erro de digitacao.
export const MAX_STOCK = 1_000_000;

// Teto do DECIMAL(10,2) de custo unitario e custo medio.
export const MAX_UNIT_COST = 99_999_999.99;
// Teto do DECIMAL(10,2) de preco e preco promocional do produto.
export const MAX_PRICE = 99_999_999.99;
// compras.valorTotal e DECIMAL(12,2).
export const MAX_PURCHASE_TOTAL = 9_999_999_999.99;

// Teto do INTEGER do Postgres, onde o estoque e guardado.
export const MAX_INTEGER = 2_147_483_647;
