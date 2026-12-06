'use strict';

/**
 * Formas de pagamento: configuracao que nasce na API e no PDV, por isso o id e
 * UUID gerado na origem (receber de novo o mesmo id nao duplica). As colunas
 * seguem `formas_pagamento` do PDV, que sincroniza esta tabela.
 *
 * Nao se apaga: vendas vao referenciar a forma usada. Sai de uso com ativo=false.
 * `criadoPor` nao cascateia, como em logs_auditoria: cadastro nao se apaga.
 */
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.createTable('formas_pagamento', {
            id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
            nome: { type: Sequelize.STRING(60), allowNull: false },
            tipoBase: { type: Sequelize.ENUM('CASH', 'PIX', 'DEBIT', 'CREDIT'), allowNull: false },
            taxaPercentual: { type: Sequelize.DECIMAL(5, 2), allowNull: false, defaultValue: 0 },
            prazoRecebimento: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
            unidadePrazo: {
                type: Sequelize.ENUM('BUSINESS_DAYS', 'CALENDAR_DAYS'),
                allowNull: false,
                defaultValue: 'BUSINESS_DAYS',
            },
            disponivelEm: {
                type: Sequelize.ENUM('COUNTER', 'ONLINE', 'BOTH'),
                allowNull: false,
                defaultValue: 'BOTH',
            },
            ativo: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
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

        // O validator ja confere, mas a regra mora tambem no banco: a sincronizacao
        // com o PDV vai gravar por outro caminho, sem passar por ele.
        await queryInterface.sequelize.query(
            'ALTER TABLE formas_pagamento ADD CONSTRAINT formas_pagamento_taxa_entre_0_e_100 ' +
            'CHECK ("taxaPercentual" BETWEEN 0 AND 100);',
        );
        await queryInterface.sequelize.query(
            'ALTER TABLE formas_pagamento ADD CONSTRAINT formas_pagamento_prazo_nao_negativo ' +
            'CHECK ("prazoRecebimento" >= 0);',
        );
    },

    async down(queryInterface) {
        await queryInterface.dropTable('formas_pagamento');

        // dropTable nao remove os tipos ENUM que o createTable criou.
        for (const column of ['tipoBase', 'unidadePrazo', 'disponivelEm', 'origem']) {
            await queryInterface.sequelize.query(`DROP TYPE IF EXISTS "enum_formas_pagamento_${column}";`);
        }
    },
};
