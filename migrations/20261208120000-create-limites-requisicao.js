'use strict';

/**
 * Contadores dos limitadores sensiveis (login, cadastro, frete, checkout, tokens
 * de API). Na memoria eles zeravam quando o container dormia ou era trocado no
 * deploy (issue #47); aqui sobrevivem.
 *
 * A chave e o prefixo do limitador mais o dono (IP, cliente ou hash do token,
 * nunca o token puro). A linha vencida e reaproveitada pelo proprio increment; a
 * que nao volta mais e apagada de vez em quando, pelo indice de expiraEm.
 */
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.createTable('limites_requisicao', {
            chave: { type: Sequelize.STRING(255), primaryKey: true, allowNull: false },
            contagem: { type: Sequelize.INTEGER, allowNull: false },
            expiraEm: { type: Sequelize.DATE, allowNull: false },
        });

        await queryInterface.addIndex('limites_requisicao', ['expiraEm'], {
            name: 'limites_requisicao_expira_em',
        });
    },

    async down(queryInterface) {
        await queryInterface.dropTable('limites_requisicao');
    },
};
