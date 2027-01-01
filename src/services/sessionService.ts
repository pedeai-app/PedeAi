import jwt from "jsonwebtoken";
import { JWT_SECRET } from "../config/auth";
import { Customer } from "../models/Customer";
import { CustomerStatus } from "../enum/CustomerStatus";
import { Role } from "../enum/Role";
import { ApiTokenScope } from "../enum/ApiTokenScope";

export interface TokenPayload {
    id: number;
    role: Role;
    // Versao da senha: o instante da ultima troca. Ausente em token antigo = 0.
    passwordVersion?: number;
}

export interface Session {
    id: number;
    role: Role;
    temporaryPassword: boolean;
    // So quando a requisicao veio com token de API; ausente na sessao do JWT.
    tokenScope?: ApiTokenScope;
    // Junto com o tokenScope: qual token, para gravar a sincronizacao do PDV.
    apiTokenId?: number;
}

type TokenOwner = Pick<Customer, "id" | "role" | "passwordChangedAt">;

const passwordVersion = (customer: Pick<Customer, "passwordChangedAt">) =>
    customer.passwordChangedAt?.getTime() ?? 0;

class SessionService {

    signToken(customer: TokenOwner) {
        const payload: TokenPayload = {
            id: customer.id,
            role: customer.role,
            passwordVersion: passwordVersion(customer),
        };

        return jwt.sign(payload, JWT_SECRET, { expiresIn: "1d" });
    }

    // O token vale um dia, mas quem manda e o banco: desativar, trocar a senha ou
    // mudar o papel tem efeito na requisicao seguinte.
    async load(payload: TokenPayload): Promise<Session | null> {
        const customer = await Customer.findByPk(payload.id, {
            attributes: ["id", "role", "status", "temporaryPassword", "passwordChangedAt"],
        });

        if (
            !customer ||
            customer.status !== CustomerStatus.ACTIVE ||
            passwordVersion(customer) !== (payload.passwordVersion ?? 0)
        ) {
            return null;
        }

        return {
            id: customer.id,
            role: customer.role,
            temporaryPassword: customer.temporaryPassword,
        };
    }
}

export default new SessionService();
