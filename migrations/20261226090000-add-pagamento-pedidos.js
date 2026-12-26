'use strict';

// Forma de pagamento escolhida no checkout do site (issue #89). Nome e tipo sao
// copiados no momento do pedido (valor historico): renomear a forma depois nao
// muda o pedido. Tudo nulo em pedido anterior a isto. trocoPara so em dinheiro.
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.addColumn('pedidos', 'formaPagamentoId', {
                type: Sequelize.UUID,
                allowNull: true,
                references: { model: 'formas_pagamento', key: 'id' },
                onUpdate: 'CASCADE',
                onDelete: 'RESTRICT',
            }, { transaction });
            await queryInterface.addColumn('pedidos', 'nomeFormaPagamento', {
                type: Sequelize.STRING(60),
                allowNull: true,
            }, { transaction });
            await queryInterface.addColumn('pedidos', 'tipoFormaPagamento', {
                type: Sequelize.ENUM('CASH', 'PIX', 'DEBIT', 'CREDIT'),
                allowNull: true,
            }, { transaction });
            await queryInterface.addColumn('pedidos', 'trocoPara', {
                type: Sequelize.DECIMAL(10, 2),
                allowNull: true,
            }, { transaction });
            await queryInterface.addConstraint('pedidos', {
                fields: ['trocoPara'],
                type: 'check',
                where: { trocoPara: { [Sequelize.Op.gt]: 0 } },
                name: 'pedidos_troco_positivo',
                transaction,
            });
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.removeConstraint('pedidos', 'pedidos_troco_positivo', { transaction });
            await queryInterface.removeColumn('pedidos', 'trocoPara', { transaction });
            await queryInterface.removeColumn('pedidos', 'tipoFormaPagamento', { transaction });
            await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_pedidos_tipoFormaPagamento";', { transaction });
            await queryInterface.removeColumn('pedidos', 'nomeFormaPagamento', { transaction });
            await queryInterface.removeColumn('pedidos', 'formaPagamentoId', { transaction });
        });
    },
};
