'use strict';

/**
 * Preco promocional do produto, valido so no site. Nulo = sem promocao; o `preco`
 * continua sendo o preco normal, que o balcao cobra e o cliente ve riscado.
 */
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.addColumn('produtos', 'precoPromocional', {
            type: Sequelize.DECIMAL(10, 2),
            allowNull: true,
        });
    },

    async down(queryInterface) {
        await queryInterface.removeColumn('produtos', 'precoPromocional');
    },
};
