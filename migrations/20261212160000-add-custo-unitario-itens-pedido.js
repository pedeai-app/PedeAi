'use strict';

// Custo do item no momento do pedido (copia de produtos.custoMedio no checkout):
// valor historico, como o preco. Nulo em pedido antigo ou produto ainda sem custo;
// a margem do painel so conta os itens com custo.
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.addColumn('itens_pedido', 'custoUnitario', {
            type: Sequelize.DECIMAL(10, 2),
            allowNull: true,
        });
        await queryInterface.addConstraint('itens_pedido', {
            fields: ['custoUnitario'],
            type: 'check',
            where: { custoUnitario: { [Sequelize.Op.gte]: 0 } },
            name: 'itens_pedido_custo_nao_negativo',
        });
    },

    async down(queryInterface) {
        await queryInterface.removeConstraint('itens_pedido', 'itens_pedido_custo_nao_negativo');
        await queryInterface.removeColumn('itens_pedido', 'custoUnitario');
    },
};
