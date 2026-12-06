'use strict';

// Indices do dashboard (GET /reports/dashboard). O periodo filtra pedidos por
// createdAt e o status entra junto; o top de produtos agrupa os itens por
// produtoId. IF NOT EXISTS porque o banco de producao pode ja ter algum criado a mao.

const INDICES = [
    { table: 'pedidos', name: 'pedidos_data_status', columns: '"createdAt", "status"' },
    { table: 'itens_pedido', name: 'itens_pedido_produto', columns: '"produtoId"' },
];

module.exports = {
    async up(queryInterface) {
        for (const { table, name, columns } of INDICES) {
            await queryInterface.sequelize.query(`CREATE INDEX IF NOT EXISTS "${name}" ON "${table}" (${columns});`);
        }
    },

    async down(queryInterface) {
        for (const { name } of INDICES) {
            await queryInterface.sequelize.query(`DROP INDEX IF EXISTS "${name}";`);
        }
    },
};
