import bcrypt from 'bcryptjs';

interface CompanyPasswordFields {
    senha_hash?: string | null;
    senha?: string | null;
    password?: string | null;
    versao_senha?: number;
}

export function matchesCompanyPassword(password: string, company: CompanyPasswordFields) {
    if ((company.versao_senha ?? 0) > 0) {
        return Boolean(company.senha_hash && bcrypt.compareSync(password, company.senha_hash));
    }
    const original = company.senha || company.senha_hash || company.password;
    return Boolean(original && (
        bcrypt.compareSync(password, original) || password === company.password || password === company.senha
    ));
}
