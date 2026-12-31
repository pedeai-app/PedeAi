'use strict';

// Ordem de gravacao das movimentacoes de estoque. Duas do mesmo produto no mesmo
// milissegundo (devolucao: RETURN e LOSS) empatavam em criadoEm, e o desempate pelo
// id (UUID aleatorio) invertia o extrato. Como toda movimentacao trava o produto
// antes de gravar, a sequencia cresce na ordem em que o saldo de cada produto mudou.
// Nas linhas antigas o valor sai na ordem fisica da tabela: so desempata, nunca decide.
module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.query(
            'ALTER TABLE movimentacoes_estoque ADD COLUMN sequencia BIGSERIAL NOT NULL',
        );
    },

    async down(queryInterface) {
        await queryInterface.sequelize.query('ALTER TABLE movimentacoes_estoque DROP COLUMN IF EXISTS sequencia');
    },
};
