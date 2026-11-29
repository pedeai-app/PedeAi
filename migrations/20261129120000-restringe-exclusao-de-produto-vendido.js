'use strict';

// Excluir produto apagava junto os itens dos pedidos antigos (ON DELETE CASCADE).
// Com RESTRICT o banco recusa excluir produto que ja aparece em pedido.

const NOME = 'itens_pedido_produtoId_fkey';

async function trocarRegra(queryInterface, onDelete) {
    await queryInterface.sequelize.transaction(async (transaction) => {
        await queryInterface.removeConstraint('itens_pedido', NOME, { transaction });
        await queryInterface.addConstraint('itens_pedido', {
            type: 'foreign key',
            name: NOME,
            fields: ['produtoId'],
            references: { table: 'produtos', field: 'id' },
            onUpdate: 'CASCADE',
            onDelete,
            transaction,
        });
    });
}

module.exports = {
    async up(queryInterface) {
        await trocarRegra(queryInterface, 'RESTRICT');
    },

    async down(queryInterface) {
        await trocarRegra(queryInterface, 'CASCADE');
    },
};
