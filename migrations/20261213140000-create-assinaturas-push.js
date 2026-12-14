'use strict';

// Assinaturas de notificacao push (Web Push), uma por dispositivo e navegador
// (ADR-0005 §2.7). E configuracao, nao movimentacao: assinatura recusada pelo
// servico de push (404/410) ou desativada pelo usuario e apagada.
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.createTable('assinaturas_push', {
            id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
            clienteId: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: { model: 'clientes', key: 'id' },
                onUpdate: 'CASCADE',
                onDelete: 'CASCADE',
            },
            // Endereco do servico de push do navegador; identifica o dispositivo.
            endpoint: { type: Sequelize.TEXT, allowNull: false, unique: true },
            p256dh: { type: Sequelize.STRING(255), allowNull: false },
            auth: { type: Sequelize.STRING(255), allowNull: false },
            userAgent: { type: Sequelize.STRING(255), allowNull: true },
            createdAt: { type: Sequelize.DATE, allowNull: false },
            updatedAt: { type: Sequelize.DATE, allowNull: false },
        });
        await queryInterface.addIndex('assinaturas_push', ['clienteId'], { name: 'assinaturas_push_cliente' });
    },

    async down(queryInterface) {
        await queryInterface.dropTable('assinaturas_push');
    },
};
