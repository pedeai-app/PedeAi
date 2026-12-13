'use strict';

// Aceite da politica de privacidade (LGPD): quando e qual versao do texto o cliente
// aceitou no cadastro. Nulo para quem se cadastrou antes da politica existir e para
// contas da equipe, que nao passam pelo cadastro do site.
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.addColumn('clientes', 'privacidadeAceitaEm', {
            type: Sequelize.DATE,
            allowNull: true,
        });
        await queryInterface.addColumn('clientes', 'privacidadeVersao', {
            type: Sequelize.STRING(20),
            allowNull: true,
        });
    },

    async down(queryInterface) {
        await queryInterface.removeColumn('clientes', 'privacidadeVersao');
        await queryInterface.removeColumn('clientes', 'privacidadeAceitaEm');
    },
};
