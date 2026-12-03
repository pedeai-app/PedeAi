'use strict';

/**
 * Configuracao da entrega: de onde a loja sai e como o frete e cobrado (ADR-0001).
 * Uma linha so, que o admin altera; cada alteracao vai para logs_auditoria.
 */
module.exports = {
    async up(queryInterface, Sequelize) {
        const dinheiro = (allowNull = false) => ({ type: Sequelize.DECIMAL(10, 2), allowNull });

        await queryInterface.createTable('configuracao_entrega', {
            id: { type: Sequelize.INTEGER, primaryKey: true, allowNull: false },
            enderecoOrigem: { type: Sequelize.STRING(255), allowNull: false },
            latitudeOrigem: { type: Sequelize.DECIMAL(10, 7), allowNull: false },
            longitudeOrigem: { type: Sequelize.DECIMAL(10, 7), allowNull: false },
            taxaBase: dinheiro(),
            raioBaseKm: { type: Sequelize.DECIMAL(5, 2), allowNull: false, defaultValue: 1 },
            valorPorKm: dinheiro(),
            degrauArredondamento: { ...dinheiro(), defaultValue: 0.5 },
            pedidoMinimoEntrega: { ...dinheiro(), defaultValue: 30 },
            raioMaximoKm: { type: Sequelize.DECIMAL(5, 2), allowNull: true },
            freteGratisAcimaDe: dinheiro(true),
            ativo: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
            createdAt: { type: Sequelize.DATE, allowNull: false },
            updatedAt: { type: Sequelize.DATE, allowNull: false },
        });
    },

    async down(queryInterface) {
        await queryInterface.dropTable('configuracao_entrega');
    },
};
