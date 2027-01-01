import { Table, Column, Model, DataType, ForeignKey, CreatedAt, UpdatedAt } from 'sequelize-typescript';
import { Customer } from './Customer';
import { ApiTokenScope } from '../enum/ApiTokenScope';

// Token de API de um ADMIN (ADR-0003): credencial do servidor MCP. So o hash
// vai para o banco; o token puro aparece uma unica vez, na criacao. Revogar grava
// revokedAt em vez de apagar. Id inteiro: so nasce na API.
@Table({
    tableName: 'tokens_api',
    // O hash nunca sai em consulta comum; so a autenticacao filtra por ele.
    defaultScope: {
        attributes: { exclude: ['tokenHash'] },
    },
})
export class ApiToken extends Model {

    @ForeignKey(() => Customer)
    @Column({ type: DataType.INTEGER, allowNull: false, field: 'usuarioId' })
    declare userId: number;

    @Column({ type: DataType.STRING(60), allowNull: false, field: 'nome' })
    declare name: string;

    @Column({ type: DataType.STRING(20), allowNull: false, field: 'prefixo' })
    declare prefix: string;

    @Column({ type: DataType.STRING(64), allowNull: false, unique: true, field: 'hashToken' })
    declare tokenHash: string;

    @Column({
        type: DataType.ENUM(...Object.values(ApiTokenScope)),
        allowNull: false,
        defaultValue: ApiTokenScope.READ_ONLY,
        field: 'escopo',
    })
    declare scope: ApiTokenScope;

    @Column({ type: DataType.DATE, allowNull: true, field: 'expiraEm' })
    declare expiresAt: Date | null;

    @Column({ type: DataType.DATE, allowNull: true, field: 'ultimoUsoEm' })
    declare lastUsedAt: Date | null;

    // So no token do PDV: o ultimo /pos/sync ou /pos/catalog que deu certo.
    @Column({ type: DataType.DATE, allowNull: true, field: 'ultimaSincronizacaoEm' })
    declare lastSyncAt: Date | null;

    @Column({ type: DataType.DATE, allowNull: true, field: 'revogadoEm' })
    declare revokedAt: Date | null;

    @CreatedAt
    declare createdAt: Date;

    @UpdatedAt
    declare updatedAt: Date;
}
