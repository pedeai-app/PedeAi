'use strict';

/**
 * Entrega ou retirada no pedido, com o frete congelado no fechamento (ADR-0001).
 * Pedidos antigos ficam como entrega, sem subtotal e com o frete a combinar (nulo).
 * A distancia nao e gravada: os termos do Mapbox nao deixam guardar a rota.
 */
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.addColumn('pedidos', 'tipoEntrega', {
                type: Sequelize.ENUM('DELIVERY', 'PICKUP'),
                allowNull: false,
                defaultValue: 'DELIVERY',
            }, { transaction });
            await queryInterface.addColumn('pedidos', 'subtotalProdutos', {
                type: Sequelize.DECIMAL(10, 2),
                allowNull: true,
            }, { transaction });
            // Nulo = a combinar com a loja; zero = gratis ou retirada.
            await queryInterface.addColumn('pedidos', 'taxaEntrega', {
                type: Sequelize.DECIMAL(10, 2),
                allowNull: true,
            }, { transaction });
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.removeColumn('pedidos', 'taxaEntrega', { transaction });
            await queryInterface.removeColumn('pedidos', 'subtotalProdutos', { transaction });
            await queryInterface.removeColumn('pedidos', 'tipoEntrega', { transaction });
            await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_pedidos_tipoEntrega";', { transaction });
        });
    },
};
