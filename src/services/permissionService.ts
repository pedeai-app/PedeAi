import { Transaction, UniqueConstraintError } from "sequelize";
import { sequelize } from "../config/database";
import { Customer } from "../models/Customer";
import { UserPermission } from "../models/UserPermission";
import { Permission, ROLE_PERMISSIONS } from "../enum/Permission";
import { Role } from "../enum/Role";
import { AuditAction } from "../enum/AuditAction";
import auditLogService from "./auditLogService";
import { AccessError } from "./accessError";

export const NOT_AN_OPERATOR = "PIN e permissões extras são só para ADMIN ou CASHIER. Altere o papel do usuário antes.";

// Aceita o proprio Customer, cujo `id` o Sequelize tipa como opcional.
interface PermissionHolder {
    id?: number;
    role: Role;
}

class PermissionService {

    // A unica pergunta "pode?" da API: o que o papel traz mais as extras do
    // usuario. O PDV responde a mesma pergunta com a mesma regra.
    async hasPermission(user: PermissionHolder, permission: Permission): Promise<boolean> {
        if (ROLE_PERMISSIONS[user.role]?.includes(permission)) {
            return true;
        }

        // Extra e so de quem trabalha na loja: o grant recusa CUSTOMER e rebaixar
        // revoga, mas uma linha antiga ou gravada a mao nao pode abrir o painel.
        if (user.id === undefined || user.role === Role.CUSTOMER) {
            return false;
        }

        const extra = await UserPermission.findOne({
            where: { userId: user.id, permission },
            attributes: ["id"],
        });

        return extra !== null;
    }

    // Tudo o que o usuario pode, na mesma regra do hasPermission: o papel mais as
    // extras gravadas no banco. E o que o site usa para montar menu e guards.
    async effectivePermissions(user: PermissionHolder): Promise<Permission[]> {
        const extras = user.id === undefined || user.role === Role.CUSTOMER
            ? []
            : await UserPermission.findAll({ where: { userId: user.id }, attributes: ["permission"] });

        return this.merge(ROLE_PERMISSIONS[user.role] ?? [], extras.map((e) => e.permission));
    }

    async listPermissions(customerId: number) {
        const customer = await this.findCustomer(customerId);

        const extras = await UserPermission.findAll({
            where: { userId: customerId },
            attributes: ["permission", "grantedBy", "createdAt"],
            order: [["permission", "ASC"]],
        });

        const fromRole = [...ROLE_PERMISSIONS[customer.role]];
        const effective = this.merge(fromRole, extras.map((e) => e.permission));

        return { role: customer.role, fromRole, extra: extras, effective };
    }

    async grant(customerId: number, permission: Permission, adminId: number) {
        return sequelize.transaction(async (transaction) => {
            // Travado: uma troca de papel para CUSTOMER ao mesmo tempo apaga as
            // extras, e a concessao nao pode entrar depois dela.
            const customer = await this.findCustomer(customerId, transaction);

            if (customer.role === Role.CUSTOMER) {
                throw new AccessError("INVALID", NOT_AN_OPERATOR);
            }

            if (ROLE_PERMISSIONS[customer.role].includes(permission)) {
                throw new AccessError("CONFLICT", "Essa permissão já vem do papel do usuário.");
            }

            try {
                const granted = await UserPermission.create(
                    { userId: customerId, permission, grantedBy: adminId },
                    { transaction },
                );

                await auditLogService.record(
                    {
                        action: AuditAction.PERMISSION_GRANTED,
                        userId: customerId,
                        createdBy: adminId,
                        details: { permission },
                    },
                    transaction,
                );

                return granted;
            } catch (error) {
                if (error instanceof UniqueConstraintError) {
                    throw new AccessError("CONFLICT", "O usuário já tem essa permissão.");
                }
                throw error;
            }
        });
    }

    // Revogar apaga a linha: permissao e configuracao, nao movimentacao. O
    // historico da concessao fica no log.
    async revoke(customerId: number, permission: Permission, adminId: number) {
        return sequelize.transaction(async (transaction) => {
            // Travado como no grant: dois DELETE juntos esperam um pelo outro, e o
            // segundo ja nao acha a permissao (404, sem log). A troca de papel para
            // CUSTOMER tambem trava esta linha.
            const customer = await this.findCustomer(customerId, transaction);

            if (customer.role === Role.CUSTOMER) {
                throw new AccessError("INVALID", NOT_AN_OPERATOR);
            }

            const granted = await UserPermission.findOne({
                where: { userId: customerId, permission },
                transaction,
                lock: transaction.LOCK.UPDATE,
            });

            if (!granted) {
                throw new AccessError("NOT_FOUND", "O usuário não tem essa permissão extra.");
            }

            await granted.destroy({ transaction });

            await auditLogService.record(
                {
                    action: AuditAction.PERMISSION_REVOKED,
                    userId: customerId,
                    createdBy: adminId,
                    details: { permission },
                },
                transaction,
            );
        });
    }

    private merge(fromRole: readonly Permission[], extras: Permission[]): Permission[] {
        return Array.from(new Set([...fromRole, ...extras])).sort();
    }

    private async findCustomer(customerId: number, transaction?: Transaction) {
        const customer = await Customer.findByPk(
            customerId,
            transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {},
        );

        if (!customer) {
            throw new AccessError("NOT_FOUND", "Cliente não encontrado.");
        }

        return customer;
    }
}

export default new PermissionService();
