import { Table, Column, Model, DataType, PrimaryKey } from 'sequelize-typescript';

// Contador de um limitador sensivel (issue #47): sobrevive ao container dormir e
// ao deploy, ao contrario da memoria. A chave ja vem com o prefixo do limitador.
// Nao e movimentacao nem configuracao: e estado tecnico, sobrescrito a cada janela.
@Table({ tableName: 'limites_requisicao', timestamps: false })
export class RateLimitCounter extends Model {

    @PrimaryKey
    @Column({ type: DataType.STRING(255), allowNull: false, field: 'chave' })
    declare key: string;

    @Column({ type: DataType.INTEGER, allowNull: false, field: 'contagem' })
    declare count: number;

    @Column({ type: DataType.DATE, allowNull: false, field: 'expiraEm' })
    declare expiresAt: Date;
}
