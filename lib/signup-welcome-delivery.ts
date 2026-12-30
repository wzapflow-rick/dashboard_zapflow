import { pg } from '@/lib/postgres';

// The official ZapFlash CRM/activation number, not the new merchant's instance.
const INSTANCE = 'zapflow_ativacao';
type Outcome = { status: 'accepted' | 'failed' | 'uncertain' | 'duplicate'; reason: string; httpStatus?: number };
type Kind = 'trial' | 'paid';
type RecordData = Record<string, unknown>;
const obj = (v: unknown): RecordData => v && typeof v === 'object' ? v as RecordData : {};
const fail = (reason: string, httpStatus?: number): Outcome => ({ status: 'failed', reason, httpStatus });
const uncertain = (reason: string, httpStatus?: number): Outcome => ({ status: 'uncertain', reason, httpStatus });

// Accept Brazilian national numbers or +55, not an arbitrary international number.
// Also permit the canonical old mobile form without its extra ninth digit.
function phoneCandidates(phone: string): string[] {
    if (!/^[+\d\s().-]+$/.test(phone)) return [];
    const digits = phone.replace(/\D/g, '').replace(/^0+/, '');
    if (phone.trim().startsWith('+') && !digits.startsWith('55')) return [];
    const national = digits.startsWith('55') && [12, 13].includes(digits.length) ? digits.slice(2) : digits;
    if (!/^[1-9]\d[2-9]\d{7,8}$/.test(national)) return [];
    if (national.length === 11 && national[2] !== '9') return [];
    const normalized = '55' + national;
    if (national.length === 11 && /^[6-9]$/.test(national[3])) {
        return [normalized, '55' + national.slice(0, 2) + national.slice(3)];
    }
    if (national.length === 10 && /^[6-9]$/.test(national[2])) {
        return [normalized, '55' + national.slice(0, 2) + '9' + national.slice(2)];
    }
    return [normalized];
}
async function request(path: string, apiKey: string, body?: unknown) {
    const url = (process.env.EVOLUTION_API_URL || process.env.EVOLUTION_URL || 'https://evo.wzapflow.com.br').replace(/\/$/, '');
    return fetch(`${url}${path}/${INSTANCE}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { apikey: apiKey, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000),
    });
}

// Interpret known provider rejection shapes without ever persisting or logging
// their raw body (which can include the recipient and the message).
async function rejectionReason(response: Response): Promise<string> {
    const data: unknown = await response.json().catch(() => null);
    const envelope = obj(data);
    const details = obj(envelope.response);
    const messages = Array.isArray(details.message) ? details.message : [];
    if (messages.some(item => obj(item).exists === false)) return 'provider_number_not_registered';
    const hints = [envelope.error, envelope.message, details.message]
        .filter((value): value is string => typeof value === 'string').join(' ');
    if (/not connected|disconnected|connection closed|inst[aâ]ncia desconectada/i.test(hints)) return 'provider_instance_not_connected';
    if (/invalid (number|jid)|not (a )?(valid|registered) (whatsapp|number)|number not registered/i.test(hints)) return 'provider_number_rejected';
    return 'provider_rejected';
}

async function deliver(phone: string, message: string): Promise<Outcome> {
    const apiKey = process.env.EVOLUTION_API_KEY;
    if (!apiKey) return fail('integration_not_configured');
    const numbers = phoneCandidates(phone);
    if (!numbers.length) return fail('invalid_number');

    let jid: string;
    try {
        const stateResponse = await request('/instance/connectionState', apiKey);
        if (!stateResponse.ok) return fail('connection_check_rejected', stateResponse.status);
        const state = obj(await stateResponse.json());
        if ((obj(state.instance).state ?? state.state) !== 'open') return fail('instance_not_connected');
        const numberResponse = await request('/chat/whatsappNumbers', apiKey, { numbers: [numbers[0]] });
        if (!numberResponse.ok) return fail('number_check_rejected', numberResponse.status);
        const data: unknown = await numberResponse.json();
        const rows = Array.isArray(data) ? data : obj(data).response;
        if (!Array.isArray(rows)) return fail('number_check_invalid_response');
        const confirmed = rows.map(obj).filter(row =>
            row.exists === true && typeof row.jid === 'string' &&
            numbers.some(number => row.jid === number + '@s.whatsapp.net'));
        const jids = [...new Set(confirmed.map(row => row.jid as string))];
        if (jids.length !== 1) return fail('number_not_verified');
        jid = jids[0];
    } catch {
        return fail('preflight_unavailable');
    }

    // No retry after starting the send: a timeout/5xx can occur after acceptance.
    // A 2xx response is not proof of acceptance without the provider message key.
    try {
        const response = await request('/message/sendText', apiKey, { number: jid, text: message, delay: 0 });
        if (!response.ok) {
            if ([400, 401, 403, 404, 422, 429].includes(response.status)) {
                return fail(await rejectionReason(response), response.status);
            }
            return uncertain('provider_outcome_unknown', response.status);
        }
        const data = obj(await response.json().catch(() => null));
        const key = obj(data.key);
        if (data.error === true || data.status === 'ERROR' || typeof key.id !== 'string' || !key.id || key.fromMe !== true ||
            (key.remoteJid !== jid && key.remoteJidAlt !== jid)) {
            return uncertain('provider_acceptance_unconfirmed', response.status);
        }
        return { status: 'accepted', reason: 'provider_accepted', httpStatus: response.status };
    } catch {
        return uncertain('send_outcome_unknown');
    }
}

// A single durable claim per company; never record name, phone, email, message,
// provider response or credentials. A crashed/uncertain attempt blocks resending
// until an operator reconciles it. Missing migration fails closed for WhatsApp,
// without preventing the account from being created.
export async function sendSignupWelcome(empresaId: number, kind: Kind, phone: string, message: string): Promise<Outcome> {
    const report = (result: Outcome): Outcome => {
        console.info('[SignupWelcome]', { empresaId, kind, status: result.status, reason: result.reason, httpStatus: result.httpStatus });
        return result;
    };
    if (!Number.isSafeInteger(empresaId) || empresaId <= 0) return report(fail('invalid_company'));
    try {
        const claimed = await pg.raw(
            `INSERT INTO signup_welcome_delivery (empresa_id, kind, status, reason)
             VALUES ($1, $2, 'processing', 'claimed')
             ON CONFLICT (empresa_id) DO NOTHING RETURNING empresa_id`,
            [empresaId, kind],
        );
        if (!claimed.length) return report({ status: 'duplicate', reason: 'already_claimed' });
    } catch {
        return report(fail('claim_unavailable'));
    }
    const result = await deliver(phone, message);
    try {
        await pg.raw(
            `UPDATE signup_welcome_delivery SET status = $2, reason = $3, http_status = $4, updated_at = NOW()
             WHERE empresa_id = $1 AND status = 'processing'`,
            [empresaId, result.status, result.reason, result.httpStatus ?? null],
        );
    } catch {
        // The durable claim still exists; leave it blocked rather than retry.
        console.warn('[SignupWelcome]', { empresaId, kind, reason: 'persist_outcome_failed' });
    }
    return report(result);
}
