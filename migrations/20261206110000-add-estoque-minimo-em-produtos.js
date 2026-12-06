'use strict';

/**
 * Estoque minimo do produto: abaixo dele o painel de gestao avisa que e hora de
 * repor (ADR-0002, Onda 1). Zero desliga o aviso, por isso e o padrao.
 */
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.addColumn('produtos', 'estoqueMinimo', {
            type: Sequelize.INTEGER,
            allowNull: false,
            defaultValue: 0,
        });
    },

    async down(queryInterface) {
        await queryInterface.removeColumn('produtos', 'estoqueMinimo');
    },
};
