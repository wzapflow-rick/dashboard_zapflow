import type { FunilEstagio } from './funil-config';
import type { AtendimentoMeta } from './crm-atendimento';
import type { InboxChat, InboxMessage } from './crm-inbox-evolution';
export type InboxLead = {id:number; remote_jid:string; nome:string|null; telefone:string|null; estagio:FunilEstagio; ativo:boolean; bloqueado:boolean; consentimento_status:string|null; opt_out_em:string|null; automacao_pausada_em:string|null; atendimento_pendente_em:string|null; ultima_interacao:string|null; etiquetas:{id:number;nome:string;cor:string}[]};
export type InboxRow = InboxChat & {lead:InboxLead|null; atendimento?:AtendimentoMeta};
export const NOTE_CATEGORIES = ['Dúvida','Objeção','Feedback','Contexto'] as const;
export type NoteCategory = typeof NOTE_CATEGORIES[number];
export type InboxNote = {id:string; contato_id:number; categoria:NoteCategory; conteudo:string; autor:string|null; created_at:string; contato_nome?:string|null; contato_telefone?:string|null};
export type ConversationMessage = InboxMessage & {local?:boolean; autor?:string|null; pending?:boolean; uncertain?:boolean};
