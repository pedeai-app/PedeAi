import { Op, Transaction } from 'sequelize';
import { sequelize } from '../config/database';
import { Customer } from '../models/Customer';
import { CustomerAddress } from '../models/CustomerAddress';
import { DeliveryAddress } from './delivery/routingProvider';

// Limite por cliente: o bastante para casa, trabalho e alguns outros lugares.
export const MAX_ADDRESSES = 10;

const TEXT_FIELDS = ['label', 'zipCode', 'street', 'number', 'complement', 'neighborhood', 'city', 'state'] as const;
const COORDINATE_FIELDS = ['latitude', 'longitude'] as const;
const ADDRESS_FIELDS = [...TEXT_FIELDS, ...COORDINATE_FIELDS];

export type AddressData = Partial<Pick<CustomerAddress, (typeof ADDRESS_FIELDS)[number]>>;

export class AddressNotFoundError extends Error {
    constructor() {
        super('Endereço não encontrado.');
    }
}

export class AddressLimitError extends Error {
    constructor() {
        super(`Você pode salvar até ${MAX_ADDRESSES} endereços. Apague um para cadastrar outro.`);
    }
}

// So os campos conhecidos: o corpo nao escolhe id, dono nem principal. Texto vazio
// vira null; coordenada 0 e valida (o validator ja recusou o que nao e numero).
function pick(data: AddressData) {
    const text = TEXT_FIELDS.map((field) => {
        const value = data[field];
        return [field, typeof value === 'string' && value.trim() ? value.trim() : null];
    });
    const coordinates = COORDINATE_FIELDS.map((field) => [field, typeof data[field] === 'number' ? data[field] : null]);

    return Object.fromEntries([...text, ...coordinates]);
}

// Trava o cliente: create, principal e remove leem e mudam varios enderecos dele, e
// duas requisicoes juntas furariam o limite ou o principal unico.
async function lockCustomer(customerId: number, transaction: Transaction) {
    await Customer.findByPk(customerId, { transaction, lock: transaction.LOCK.UPDATE, attributes: ['id'] });
}

class AddressService {

    list(customerId: number) {
        return CustomerAddress.findAll({
            where: { customerId },
            order: [['isPrimary', 'DESC'], ['createdAt', 'ASC'], ['id', 'ASC']],
        });
    }

    // Endereco de outra pessoa responde igual a inexistente: nao revela que existe.
    async findOwned(customerId: number, addressId: number, transaction?: Transaction) {
        const address = await CustomerAddress.findOne({ where: { id: addressId, customerId }, transaction });
        if (!address) {
            throw new AddressNotFoundError();
        }
        return address;
    }

    // O primeiro endereco ja nasce principal.
    async create(customerId: number, data: AddressData) {
        return sequelize.transaction(async (transaction) => {
            await lockCustomer(customerId, transaction);
            const count = await CustomerAddress.count({ where: { customerId }, transaction });
            if (count >= MAX_ADDRESSES) {
                throw new AddressLimitError();
            }

            return CustomerAddress.create(
                { ...pick(data), customerId, isPrimary: count === 0 },
                { transaction, fields: [...ADDRESS_FIELDS, 'customerId', 'isPrimary'] },
            );
        });
    }

    async update(customerId: number, addressId: number, data: AddressData) {
        const address = await this.findOwned(customerId, addressId);

        return address.update(pick(data), { fields: [...ADDRESS_FIELDS] });
    }

    async setPrimary(customerId: number, addressId: number) {
        return sequelize.transaction(async (transaction) => {
            await lockCustomer(customerId, transaction);
            const address = await this.findOwned(customerId, addressId, transaction);
            if (address.isPrimary) {
                return address;
            }
            // Desmarca os outros antes de marcar: o banco aceita um principal so por cliente.
            await CustomerAddress.update(
                { isPrimary: false },
                { where: { customerId, isPrimary: true, id: { [Op.ne]: addressId } }, transaction },
            );
            return address.update({ isPrimary: true }, { transaction });
        });
    }

    // Se o apagado era o principal, o mais antigo que sobrou assume.
    async remove(customerId: number, addressId: number) {
        await sequelize.transaction(async (transaction) => {
            await lockCustomer(customerId, transaction);
            const address = await this.findOwned(customerId, addressId, transaction);
            await address.destroy({ transaction });

            if (address.isPrimary) {
                const next = await CustomerAddress.findOne({
                    where: { customerId },
                    order: [['createdAt', 'ASC'], ['id', 'ASC']],
                    transaction,
                });
                await next?.update({ isPrimary: true }, { transaction });
            }
        });
    }

    toDeliveryAddress(address: CustomerAddress): DeliveryAddress {
        return {
            street: address.street,
            number: address.number,
            complement: address.complement ?? undefined,
            neighborhood: address.neighborhood ?? undefined,
            city: address.city,
            state: address.state,
            zipCode: address.zipCode ?? undefined,
        };
    }
}

export default new AddressService();
