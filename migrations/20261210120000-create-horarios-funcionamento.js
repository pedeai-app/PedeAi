'use strict';

/**
 * Horario de funcionamento da loja (issue #77): um turno por linha, mais de um por
 * dia se houver intervalo. O dia e o da abertura; fechaAs antes de abreAs passa da
 * meia-noite (iguais a API recusa). Tabela vazia = loja sem horario, aceita pedido a qualquer hora.
 */
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.createTable('horarios_funcionamento', {
            id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
            diaSemana: { type: Sequelize.SMALLINT, allowNull: false },
            abreAs: { type: Sequelize.TIME, allowNull: false },
            fechaAs: { type: Sequelize.TIME, allowNull: false },
            criadoEm: { type: Sequelize.DATE, allowNull: false },
            atualizadoEm: { type: Sequelize.DATE, allowNull: false },
        });
        await queryInterface.sequelize.query(
            'ALTER TABLE horarios_funcionamento ADD CONSTRAINT horarios_funcionamento_dia_semana_check CHECK ("diaSemana" BETWEEN 0 AND 6)',
        );
    },

    async down(queryInterface) {
        await queryInterface.dropTable('horarios_funcionamento');
    },
};
