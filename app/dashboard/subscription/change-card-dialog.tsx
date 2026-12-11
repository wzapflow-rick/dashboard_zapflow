'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { loadMercadoPago } from '@mercadopago/sdk-js';
import { getMPPublicKeyForSubscription, updatePaymentCard } from '@/app/actions/subscription';

type FieldKind = 'cardNumber' | 'expirationDate' | 'securityCode';
type Field = {
    mount: (id: string) => Field;
    unmount: () => void;
    on: (event: string, callback: (data?: { bin?: string | null }) => void) => void;
    update: (data: { settings: object }) => void;
};
type Identification = { id: string; name: string };
type SecureCardSDK = {
    getIdentificationTypes: () => Promise<Identification[]>;
    getPaymentMethods: (search: { bin: string }) => Promise<{
        results: Array<{ settings?: Array<{ card_number?: object; security_code?: object }> }>;
    }>;
    fields: {
        create: (kind: FieldKind, options: { placeholder: string; srLabel: string; ariaRequired: boolean }) => Field;
        createCardToken: (data: { cardholderName: string; identificationType: string; identificationNumber: string })
            => Promise<{ id?: string } | undefined>;
    };
};

const secureFields = [
    { key: 'cardNumber', label: 'Número do cartão', placeholder: 'Número do cartão' },
    { key: 'expirationDate', label: 'Validade', placeholder: 'MM/AA' },
    { key: 'securityCode', label: 'Código de segurança', placeholder: 'CVV' },
] as const;

const loadError = 'Não foi possível carregar o formulário seguro do Mercado Pago. Feche e tente novamente.';
const control = 'w-full min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900';

export function ChangeCardDialog({ onClose, onSaved }: {
    onClose: () => void;
    onSaved: (warning?: string) => void;
}) {
    const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
    const dialog = useRef<HTMLDialogElement>(null);
    const sdk = useRef<SecureCardSDK | null>(null);
    const busy = useRef(false);
    const [saving, setSaving] = useState(false);
    const [ready, setReady] = useState(false);
    const [initializationError, setInitializationError] = useState('');
    const [submitError, setSubmitError] = useState('');
    const [documentTypes, setDocumentTypes] = useState<Identification[]>([]);

    useEffect(() => {
        const element = dialog.current;
        element?.showModal();
        return () => { element?.close(); };
    }, []);

    useEffect(() => {
        let alive = true;
        let failed = false;
        let currentBin: string | null = null;
        const fields: Partial<Record<FieldKind, Field>> = {};
        const mounted = new Set<FieldKind>();
        const fail = (message: string) => {
            if (!alive) return;
            failed = true;
            sdk.current = null;
            setReady(false);
            setInitializationError(message);
        };
        const timer = window.setTimeout(() => fail(loadError), 15_000);

        async function initialize() {
            try {
                const key = await getMPPublicKeyForSubscription();
                if (!alive || failed) return;
                if (!key) {
                    window.clearTimeout(timer);
                    fail('A troca de cartão ainda não está configurada. Fale com o suporte.');
                    return;
                }
                if (!window.MercadoPago) await loadMercadoPago();
                if (!alive || failed) return;
                const MercadoPago = window.MercadoPago as unknown as new (key: string, options: { locale: string }) => SecureCardSDK;
                const mp = new MercadoPago(key, { locale: 'pt-BR' });
                const options = await mp.getIdentificationTypes();
                if (!alive || failed) return;
                if (!options.length) throw new Error('Missing identification types');
                setDocumentTypes(options);
                for (const { key, label, placeholder } of secureFields) {
                    const field = mp.fields.create(key, { placeholder, srLabel: label, ariaRequired: true });
                    fields[key] = field;
                    field.on('error', () => fail(loadError));
                    field.on('ready', () => {
                        if (!alive || failed) return;
                        mounted.add(key);
                        if (mounted.size === secureFields.length) {
                            window.clearTimeout(timer);
                            sdk.current = mp;
                            setReady(true);
                        }
                    });
                }
                fields.cardNumber?.on('binChange', async (data) => {
                    const bin = data?.bin ?? null;
                    currentBin = bin;
                    if (!bin) return;
                    try {
                        const response = await mp.getPaymentMethods({ bin });
                        if (!alive || failed || currentBin !== bin) return;
                        const settings = response.results[0]?.settings?.[0];
                        if (settings?.card_number) fields.cardNumber?.update({ settings: settings.card_number });
                        if (settings?.security_code) fields.securityCode?.update({ settings: settings.security_code });
                    } catch {
                        // Não registrar BIN ou erros que possam conter os dados do cartão.
                    }
                });
                for (const { key } of secureFields) fields[key]?.mount(`${id}-${key}`);
            } catch {
                window.clearTimeout(timer);
                fail(loadError);
            }
        }
        void initialize();
        return () => {
            alive = false;
            sdk.current = null;
            window.clearTimeout(timer);
            for (const field of Object.values(fields)) field.unmount();
        };
    }, [id]);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const mp = sdk.current;
        if (!ready || !mp || busy.current) return;
        const data = new FormData(event.currentTarget);
        busy.current = true;
        setSaving(true);
        setSubmitError('');
        try {
            let token: string | undefined;
            try {
                token = (await mp.fields.createCardToken({
                    cardholderName: String(data.get('holder') ?? '').trim(),
                    identificationType: String(data.get('documentType') ?? ''),
                    identificationNumber: String(data.get('document') ?? '').replace(/[^a-zA-Z0-9]/g, ''),
                }))?.id;
            } catch {
                setSubmitError('Não foi possível validar o cartão. Confira os dados e tente novamente.');
                return;
            }
            if (!token) {
                setSubmitError('Confira os dados do cartão e tente novamente.');
                return;
            }
            const result = await updatePaymentCard(token);
            if (result.success) onSaved(result.warning);
            else setSubmitError(result.error ?? 'Não foi possível atualizar o cartão.');
        } catch {
            setSubmitError('Não foi possível confirmar a troca. Verifique sua assinatura antes de tentar novamente.');
        } finally {
            setSaving(false);
            busy.current = false;
        }
    }

    return (
        <dialog ref={dialog} aria-labelledby={`${id}-title`} aria-describedby={`${id}-help`}
            className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl bg-white p-6 text-slate-900 shadow-2xl backdrop:bg-black/60 dark:bg-zinc-900 dark:text-white"
            onCancel={event => { event.preventDefault(); if (!busy.current) onClose(); }}>
            <h3 id={`${id}-title`} className="text-xl font-bold">Alterar cartão da assinatura</h3>
            <p id={`${id}-help`} className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                Troque o cartão da sua assinatura atual. Seu plano e valor não mudam. Os dados do cartão são coletados pelo Mercado Pago.
            </p>
            {!ready && !initializationError && <p className="mt-4 text-sm" role="status">Carregando formulário seguro…</p>}
            {(initializationError || submitError) && <p className="mt-4 text-sm text-red-700 dark:text-red-300" role="alert">{initializationError || submitError}</p>}
            <form onSubmit={submit} className="mt-4 space-y-4">
                <fieldset disabled={!ready || saving} className="space-y-3" hidden={!!initializationError}>
                    <div className="grid grid-cols-2 gap-3">
                        {secureFields.map(({ key, label }) => (
                            <div key={key} className={key === 'cardNumber' ? 'col-span-2' : ''}>
                                <p className="mb-1 text-sm font-medium">{label}</p>
                                <div id={`${id}-${key}`} className={control} />
                            </div>
                        ))}
                    </div>
                    <label className="block text-sm font-medium">Nome no cartão
                        <input className={control} name="holder" required autoComplete="cc-name" maxLength={100} />
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                        <label className="block text-sm font-medium">Tipo de documento
                            <select className={control} name="documentType" required>
                                {documentTypes.map(doc => <option value={doc.id} key={doc.id}>{doc.name}</option>)}
                            </select>
                        </label>
                        <label className="block text-sm font-medium">Número do documento
                            <input className={control} name="document" required maxLength={32} />
                        </label>
                    </div>
                </fieldset>
                <div className="flex justify-end gap-3">
                    <button type="button" disabled={saving} onClick={onClose} className="min-h-11 rounded-xl border px-4 font-semibold">
                        {initializationError ? 'Fechar' : 'Cancelar'}
                    </button>
                    {!initializationError && (
                        <button type="submit" disabled={!ready || saving} className="min-h-11 rounded-xl bg-primary px-4 font-semibold text-white disabled:opacity-50">
                            {saving ? 'Salvando…' : 'Salvar novo cartão'}
                        </button>
                    )}
                </div>
            </form>
        </dialog>
    );
}
