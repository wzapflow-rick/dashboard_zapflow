import { matchesAtendimento,parseAtendimentoEvent,ASSIGN_EVENT,RETURN_EVENT } from './crm-atendimento';
import type {InboxRow} from './crm-inbox-types';
const time=Date.parse('2026-12-29T16:00:00Z');
const row=(partial:Partial<InboxRow>={})=>({jid:'5511000000000@s.whatsapp.net',alias:null,nome:'Teste',telefone:'5511000000000',preview:'Olá',at:'2026-12-29T15:00:00Z',unread:2,fromMe:false,lead:null,...partial}) satisfies InboxRow;
test('incoming awaiting team and outgoing awaiting client are distinct',()=>{
 expect(matchesAtendimento(row(),'reply','admin',time)).toBe(true);
 expect(matchesAtendimento(row({fromMe:true}),'waiting','admin',time)).toBe(true);
 expect(matchesAtendimento(row({preview:''}),'reply','admin',time)).toBe(false);
 expect(matchesAtendimento(row({fromMe:true}),'reply','admin',time)).toBe(false);
});
test('unread, assigned and unassigned filters include unsaved chats safely',()=>{
 expect(matchesAtendimento(row(),'unread','admin',time)).toBe(true);
 expect(matchesAtendimento(row(),'unassigned','admin',time)).toBe(true);
 const assigned=row({atendimento:{responsavel:{key:'operator:colega',nome:'colega'},retorno:null}});
 expect(matchesAtendimento(assigned,'mine','operator:colega',time)).toBe(true);
 expect(matchesAtendimento(assigned,'mine','admin',time)).toBe(false);
});
test('due vs upcoming and cleared reminders',()=>{
 const due=row({atendimento:{responsavel:null,retorno:{em:'2026-12-29T15:00:00Z',nota:''}}});
 const future=row({atendimento:{responsavel:null,retorno:{em:'2026-12-30T15:00:00Z',nota:''}}});
 expect(matchesAtendimento(due,'due','admin',time)).toBe(true);
 expect(matchesAtendimento(future,'due','admin',time)).toBe(false);
 expect(matchesAtendimento(future,'return','admin',time)).toBe(true);
 expect(parseAtendimentoEvent(RETURN_EVENT,{retorno:null})).toEqual({retorno:null});
 expect(parseAtendimentoEvent(RETURN_EVENT,{retorno:{em:'invalid',nota:'x'}})).toEqual({retorno:null});
 expect(parseAtendimentoEvent(ASSIGN_EVENT,{responsavel:{key:'admin',nome:'Administrador'}})).toEqual({responsavel:{key:'admin',nome:'Administrador'}});
});
