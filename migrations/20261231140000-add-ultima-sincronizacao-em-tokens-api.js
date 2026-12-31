'use strict';

// Ultima sincronizacao de cada PDV (issue #91): gravada quando o /pos/sync ou o
// /pos/catalog do token responde com sucesso. O dashboard mostra a mais recente,
// para a dona da loja saber se as vendas do balcao estao em dia. Nulo: o PDV
// desse token nunca sincronizou.
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.addColumn('tokens_api', 'ultimaSincronizacaoEm', {
            type: Sequelize.DATE,
            allowNull: true,
        });
    },

    async down(queryInterface) {
        await queryInterface.removeColumn('tokens_api', 'ultimaSincronizacaoEm');
    },
};
