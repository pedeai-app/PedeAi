'use strict';

// Quando a senha mudou pela ultima vez. Tokens emitidos antes disso deixam de valer.
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.addColumn('clientes', 'senhaAlteradaEm', {
            type: Sequelize.DATE,
            allowNull: true,
        });
    },

    async down(queryInterface) {
        await queryInterface.removeColumn('clientes', 'senhaAlteradaEm');
    },
};
