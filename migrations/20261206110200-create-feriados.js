'use strict';

/**
 * Feriados: entram na conta do prazo de recebimento em dias uteis. Nascem na API
 * e no PDV, por isso o id e UUID gerado na origem. Colunas de `feriados` do PDV;
 * a data e unica, como la.
 *
 * Feriado cadastrado por engano pode ser apagado: nenhum registro aponta para ele,
 * e a exclusao fica em logs_auditoria.
 */
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.createTable('feriados', {
            id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
            data: { type: Sequelize.DATEONLY, allowNull: false, unique: true },
            descricao: { type: Sequelize.STRING(100), allowNull: false },
            criadoPor: {
                type: Sequelize.INTEGER,
                allowNull: true,
                references: { model: 'clientes', key: 'id' },
                onUpdate: 'CASCADE',
                onDelete: 'NO ACTION',
            },
            origem: { type: Sequelize.ENUM('API', 'PDV'), allowNull: false },
            criadoEm: { type: Sequelize.DATE, allowNull: false },
            atualizadoEm: { type: Sequelize.DATE, allowNull: false },
        });
    },

    async down(queryInterface) {
        await queryInterface.dropTable('feriados');
        await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_feriados_origem";');
    },
};
