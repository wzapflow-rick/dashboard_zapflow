import type { PoolClient } from 'pg';
import { pg } from '@/lib/postgres';
import { customerPhoneIdentity, type CustomerPhoneIdentity } from '@/lib/customer-phone';
import type { Id } from '@/lib/types/domain';

// Não use coerção por truthiness: a representação antiga "false" é verdadeira em JS.
export function readSavedBotMode(value: unknown): boolean | null {
    if (value === true || value === 'true' || value === 't') return true;
    if (value === false || value === 'false' || value === 'f') return false;
    return null;
}

// O SQL usa a mesma regra do mapa de clientes: pares nacionais/55 só para
// números brasileiros inequívocos, e nenhuma correspondência por sufixo.
export function customerPhoneCondition(column: 'telefone' | 'telefone_cliente') {
    const eligible = `${column} ~ '^[[:space:]]*[+]?[0-9().[:space:]-]+$'`;
    const digits = `regexp_replace(${column}, '[^0-9]', '', 'g')`;
    const explicit = `(${column} ~ '^[[:space:]]*[+]')`;
    return `(${eligible} AND ((${digits} = $2 AND ${explicit} = $3::boolean) OR ${digits} = $4::text))`;
}

export function customerPhoneParams(empresaId: Id, phone: CustomerPhoneIdentity) {
    return [empresaId, phone.digits, phone.explicitCountry, phone.alternate];
}

/**
 * Um único modo humano explícito bloqueia a saudação do contato. Duplicatas
 * antigas não podem ocultar essa preferência; a busca sempre é por loja.
 */
export async function customerHasHumanMode(empresaId: Id, sender: string): Promise<boolean> {
    const phone = customerPhoneIdentity(sender);
    // Um LID sem telefone alternativo só casa com um LID já registrado,
    // nunca com um telefone formado pelos dígitos desse identificador.
    const exactLid = !phone && /^\d+@lid$/.test(sender);
    if (!phone && !exactLid) return false;

    // to_jsonb também cobre instalações legadas sem a coluna: ausência não é modo humano.
    const rows = await pg.raw<{ modo_robo: string | null }>(
        `SELECT to_jsonb(c)->>'modo_robo' AS modo_robo FROM clientes c
          WHERE c.empresa_id = $1 AND ${phone ? customerPhoneCondition('telefone') : 'c.telefone = $2'}`,
        phone ? customerPhoneParams(empresaId, phone) : [empresaId, sender],
    );
    return rows.some(row => readSavedBotMode(row.modo_robo) === false);
}

type LookupCustomer = {
    id: number;
    nome: string | null;
    endereco: string | null;
    bairro_entrega: string | null;
    cidade: string | null;
};

export async function findCustomerByPhone(empresaId: Id, value: unknown, client?: PoolClient): Promise<LookupCustomer | null> {
    const phone = customerPhoneIdentity(value);
    if (!phone) return null;
    const query = `SELECT c.id, c.nome, c.endereco, c.bairro_entrega, to_jsonb(c)->>'cidade' AS cidade
         FROM clientes c WHERE c.empresa_id = $1 AND ${customerPhoneCondition('telefone')}
         ORDER BY c.id DESC LIMIT 1`;
    const params = customerPhoneParams(empresaId, phone);
    const { rows } = client ? await client.query<LookupCustomer>(query, params) : await pg.query<LookupCustomer>(query, params);
    return rows[0] ?? null;
}

type CustomerDetails = {
    nome?: string | null;
    endereco?: string | null;
    bairro_entrega?: string | null;
    bairro?: string | null;
    cidade?: string | null;
    estado?: string | null;
    numero?: string | null;
    complemento?: string | null;
    referencia?: string | null;
    origem?: string | null;
};

export async function saveCustomerByPhone(
    empresaId: Id,
    value: unknown,
    details: CustomerDetails,
    updateExisting = false,
): Promise<{ id: number; created: boolean } | null> {
    const phone = customerPhoneIdentity(value);
    if (!phone) return null;

    const client = await pg.getClient();
    try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
        // Trava compartilhada no banco: formatos diferentes não conseguem
        // criar fichas concorrentes. As antigas permanecem intocadas.
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended('zapflash:cliente:' || $1::bigint::text || ':' || $2::text, 0))",
            [empresaId, phone.key]);
        const existing = await findCustomerByPhone(empresaId, value, client);
        if (existing) {
            if (updateExisting) await client.query(
                `UPDATE clientes SET nome = COALESCE(NULLIF($3, ''), nome),
                    endereco = COALESCE(NULLIF($4, ''), endereco),
                    bairro_entrega = COALESCE(NULLIF($5, ''), bairro_entrega)
                  WHERE empresa_id = $1 AND id = $2`,
                [empresaId, existing.id, details.nome ?? null, details.endereco ?? null, details.bairro_entrega ?? null],
            );
            await client.query('COMMIT');
            return { id: existing.id, created: false };
        }

        // As integrações gravam campos opcionais que o cadastro simples não usa.
        const columns = {
            empresa_id: empresaId, telefone: phone.stored, nome: details.nome || 'Cliente sem nome',
            endereco: details.endereco, bairro_entrega: details.bairro_entrega, bairro: details.bairro,
            cidade: details.cidade, estado: details.estado, numero: details.numero,
            complemento: details.complemento, referencia: details.referencia, origem: details.origem,
        };
        const entries = Object.entries(columns).filter(([, data]) => data !== undefined);
        const { rows: [created] } = await client.query<{ id: number }>(
            `INSERT INTO clientes (${entries.map(([col]) => `"${col}"`).join(', ')})
             VALUES (${entries.map((_, index) => `$${index + 1}`).join(', ')}) RETURNING id`,
            entries.map(([, data]) => data),
        );
        await client.query('COMMIT');
        return { id: created.id, created: true };
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}
