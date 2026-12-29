/** @jest-environment node */
import {enviarMensagemInbox} from './crm-inbox';
import {requireCrmAccess} from '@/lib/crm-operator-session';
import {pg} from '@/lib/postgres';
import {transacaoCRM} from '@/lib/crm-etiquetas';
import {inboxConnection,inboxMessages,inboxEvo,verificarNumero,type InboxMessage} from '@/lib/crm-inbox-evolution';
jest.mock('@/lib/crm-operator-session',()=>({requireCrmAccess:jest.fn()}));
jest.mock('@/lib/postgres',()=>({pg:{raw:jest.fn()}}));
jest.mock('@/app/actions/remarketing',()=>({getMensagens:jest.fn()}));
jest.mock('@/app/actions/crm',()=>({getRegrasEtiqueta:jest.fn()}));
jest.mock('@/lib/crm-etiquetas',()=>({aplicarEtiquetaCRM:jest.fn(),cancelarEnviosEtiqueta:jest.fn(),transacaoCRM:jest.fn()}));
jest.mock('@/lib/crm-interacoes',()=>({concluirAtendimentoContato:jest.fn()}));
jest.mock('@/lib/crm-estagio-db',()=>({moverEstagioInbox:jest.fn()}));
jest.mock('@/lib/crm-atendimento-db',()=>({accessKey:jest.fn(),listarResponsaveis:jest.fn(),carregarAtendimento:jest.fn(),registrarMetaAtendimento:jest.fn()}));
jest.mock('@/lib/crm-inbox-evolution',()=>({...jest.requireActual('@/lib/crm-inbox-evolution'),inboxConnection:jest.fn(),inboxMessages:jest.fn(),inboxEvo:jest.fn(),verificarNumero:jest.fn()}));
const jid='5511990000000@s.whatsapp.net';
const input={leadId:1,jid,texto:'Hoje vocês recebem pedidos pelo WhatsApp?',requestId:'12345678-1234-4321-8234-123456789012'};
const message=(text:string,fromMe=false):InboxMessage=>({id:'mock',jid,alias:null,fromMe,text,kind:'texto',at:'2026-12-29T19:20:00Z',status:null,media:false});
const base={id:1,remote_jid:jid,telefone:'5511990000000',ativo:true,bloqueado:false,opt_out_em:null,consentimento_status:'pendente',estagio:'lead_frio',contato_inicial_em:'2026-12-29T19:22:00Z'};
let contato:any;
let duplicate=false;
let suppressed=false;
const query=jest.fn(async (sql:string,args?:unknown[])=>{
  if(sql.includes('SELECT * FROM remarketing_contatos'))return {rows:[contato]};
  if(sql.includes('crm:buscar_contatos'))return {rows:[{...contato,opt_out_em:suppressed?'2026-12-29':contato.opt_out_em}]};
  if(sql.includes('SELECT id FROM remarketing_interacoes'))return {rows:duplicate?[{id:1}]:[]};
  if(sql.includes('INSERT INTO remarketing_interacoes'))return {rows:[{id:'claim'}]};
  if(sql.includes('SET contato_inicial_em'))return {rows:[{id:1}]};
  return {rows:[]};
});
beforeEach(()=>{
 jest.clearAllMocks();
 contato={...base};duplicate=false;suppressed=false;
 (requireCrmAccess as jest.Mock).mockResolvedValue({role:'operator',username:'fixture'});
 (pg.raw as jest.Mock).mockImplementation(async()=>[contato]);
 (transacaoCRM as jest.Mock).mockImplementation(async(fn:any)=>fn({query}));
 (inboxConnection as jest.Mock).mockResolvedValue('open');
 (verificarNumero as jest.Mock).mockResolvedValue({jid,telefone:contato.telefone});
 (inboxMessages as jest.Mock).mockResolvedValue({messages:[],hasMore:false});
 (inboxEvo as jest.Mock).mockResolvedValue({key:{id:'provider-mock',remoteJid:jid,fromMe:true},status:'PENDING'});
});
test('continues two manual messages after an actual reply that predated first CRM send, even with stale consent',async()=>{
 (inboxMessages as jest.Mock).mockResolvedValue({messages:[message('Temos lanches e salgados'),message('Que legal!',true)],hasMore:false});
 expect(await enviarMensagemInbox(input)).toMatchObject({success:true,texto:input.texto});
 expect(await enviarMensagemInbox({...input,requestId:'12345678-1234-4321-8234-123456789013'})).toMatchObject({success:true,texto:input.texto});
 expect(inboxEvo).toHaveBeenCalledTimes(2);
 expect(inboxEvo).toHaveBeenCalledWith('/message/sendText',{number:jid,text:input.texto});
 expect(query.mock.calls.some(([sql])=>sql.includes('SET contato_inicial_em'))).toBe(false);
 expect(query.mock.calls.some(([sql])=>sql.includes('automacao_pausada_em=COALESCE'))).toBe(true);
});
test('first manual message is sent literally; reserves the first contact',async()=>{
 contato.contato_inicial_em=null;
 expect(await enviarMensagemInbox(input)).toMatchObject({success:true,texto:input.texto});
 expect(inboxEvo).toHaveBeenCalledWith('/message/sendText',{number:jid,text:input.texto});
 expect(query.mock.calls.some(([sql])=>sql.includes('SET contato_inicial_em'))).toBe(true);
});
test('outbound-only history cannot unlock a new unsolicited approach',async()=>{
 (inboxMessages as jest.Mock).mockResolvedValue({messages:[message('Oi',true)],hasMore:false});
 expect(await enviarMensagemInbox(input)).toMatchObject({success:false,error:expect.stringContaining('Aguarde')});
 expect(inboxEvo).not.toHaveBeenCalled();
});
test('provider history error does not bypass the initial outreach guard',async()=>{
 (inboxMessages as jest.Mock).mockRejectedValueOnce(new Error('unavailable'));
 expect(await enviarMensagemInbox(input)).toMatchObject({success:false,error:expect.stringContaining('Aguarde')});
 expect(inboxEvo).not.toHaveBeenCalled();
});
test('a reply asking SAIR never authorizes a continuation',async()=>{
 (inboxMessages as jest.Mock).mockResolvedValue({messages:[message('Oi'),message('SAIR')],hasMore:false});
 expect(await enviarMensagemInbox(input)).toMatchObject({success:false,error:expect.stringContaining('descadastro')});
 expect(inboxEvo).not.toHaveBeenCalled();
});
test.each([['blocked',{bloqueado:true}],['revoked',{consentimento_status:'revogado'}],['opted-out',{opt_out_em:'2026-12-29'}]])('does not send to %s even with a reply',async(_label,flag)=>{
 Object.assign(contato,flag);
 (inboxMessages as jest.Mock).mockResolvedValue({messages:[message('Oi')],hasMore:false});
 expect(await enviarMensagemInbox(input)).toMatchObject({success:false});
 expect(inboxEvo).not.toHaveBeenCalled();
});
test('does not send duplicate request or suppressed matching phone',async()=>{
 (inboxMessages as jest.Mock).mockResolvedValue({messages:[message('Oi')],hasMore:false});
 duplicate=true;
 expect(await enviarMensagemInbox(input)).toMatchObject({success:false});
 duplicate=false;suppressed=true;
 expect(await enviarMensagemInbox(input)).toMatchObject({success:false});
 expect(inboxEvo).not.toHaveBeenCalled();
});
