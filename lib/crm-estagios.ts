import type {FunilEstagio} from './funil-config';
export const CRM_ESTAGIOS: Record<FunilEstagio,{nome:string;cor:string;descricao:string}> = {
 lead_frio:{nome:'Lead frio',cor:'#60a5fa',descricao:'Primeiro contato'},
 lead_morno:{nome:'Lead morno',cor:'#f59e0b',descricao:'Em conversa'},
 lead_quente:{nome:'Lead quente',cor:'#fb7185',descricao:'Interessado'},
 trial:{nome:'Em teste',cor:'#a78bfa',descricao:'Experimentando o ZapFlash'},
 cliente:{nome:'Cliente',cor:'#34d399',descricao:'Assinante'},
 perdido:{nome:'Sem interesse',cor:'#94a3b8',descricao:'Prospecção encerrada'},
};
export const CRM_ESTAGIOS_ORDEM:FunilEstagio[]=['lead_frio','lead_morno','lead_quente','trial','cliente','perdido'];
