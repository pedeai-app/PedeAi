import { Table, Column, Model, DataType, Default, HasMany, ForeignKey, BelongsTo } from 'sequelize-typescript';
import { CartItem } from './CartItem';
import { Category } from './Category';

// O custo medio fica fora de toda consulta por padrao: as rotas publicas devolvem o
// produto inteiro, e o custo da loja nao pode vazar para o cliente. Quem precisa
// dele (compras, relatorios) pede Product.scope('withCost').
@Table({
    tableName: 'produtos',
    defaultScope: { attributes: { exclude: ['averageCost'] } },
    scopes: { withCost: {} },
})

export class Product extends Model {

    @HasMany(() => CartItem)
    cartItems!: CartItem[];

    @Column({
        type: DataType.STRING,
        allowNull: false,
        field: 'nome',
    })
   declare name: string;

    @Column({
        type: DataType.STRING,
        allowNull: true,
        field: 'descricao',
    })
    declare description?: string;

    @Column({
        type: DataType.DECIMAL(10, 2),
        allowNull: false,
        field: 'preco',
    })
    declare price: number;

    // Vale no site e, com promotionAtCounter, no balcao. Nulo = sem promocao. Quem decide o preco cobrado e o
    // services/productPrice, nunca este campo direto.
    @Column({
        type: DataType.DECIMAL(10, 2),
        allowNull: true,
        field: 'precoPromocional',
    })
    declare promotionalPrice?: number | null;

    // Escolha da promocao atual: sem promocao, volta a falso.
    @Default(false)
    @Column({
        type: DataType.BOOLEAN,
        allowNull: false,
        field: 'promocaoNoBalcao',
    })
    declare promotionAtCounter: boolean;

    @Default(0)
    @Column({
        type: DataType.INTEGER,
        allowNull: false,
        field: 'estoque',
    })
    declare stock: number;

    // Estoque de 1 ate este numero entra no alerta de estoque baixo do painel. Zero
    // usa o limiar padrao (LOW_STOCK_THRESHOLD, em reportService).
    @Default(0)
    @Column({
        type: DataType.INTEGER,
        allowNull: false,
        field: 'estoqueMinimo',
    })
    declare minStock: number;

    // Custo medio ponderado (ADR-0002 §2.5). Nulo ate a primeira compra ou o custo
    // inicial trazido do PDV. DECIMAL volta do pg como string.
    @Column({
        type: DataType.DECIMAL(10, 2),
        allowNull: true,
        field: 'custoMedio',
    })
    declare averageCost?: string | null;

    @Column({
        type: DataType.STRING,
        allowNull: true,
        field: 'imagemUrl',
    })
    declare imageUrl?: string | null;

    // 160x160, para as listas. Nulo quando a foto e uma URL externa digitada a mao.
    @Column({
        type: DataType.STRING,
        allowNull: true,
        field: 'imagemMiniaturaUrl',
    })
    declare thumbnailUrl?: string | null;

    @Default(true)
    @Column({
        type: DataType.BOOLEAN,
        allowNull: false,
        field: 'ativo',
    })
    declare active: boolean;

    @ForeignKey(() => Category)
    @Column({
        type: DataType.INTEGER,
        allowNull: true,
        field: 'categoriaId',
    })
    declare categoryId?: number;

    @BelongsTo(() => Category)
    declare category?: Category;

    // Codigo do product no sistema de PDV da loja. E a chave que faz a proxima
    // exportacao atualizar este product em vez de duplicar. Nulo para o que foi
    // cadastrado a mao no admin.
    @Column({
        type: DataType.STRING(40),
        allowNull: true,
        unique: true,
        field: 'codigoPdv',
    })
    declare pdvCode?: string | null;
}

