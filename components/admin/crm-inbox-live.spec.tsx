import {render,screen,fireEvent,act,waitFor} from '@testing-library/react';
import InboxPage from './crm-inbox';
import {getInbox,getEtiquetasInbox,getNotasInbox} from '@/app/actions/crm-inbox';
jest.mock('@/app/actions/crm-inbox',()=>({getInbox:jest.fn(),getConversaInbox:jest.fn(),getEtiquetasInbox:jest.fn(),getNotasInbox:jest.fn(),enviarMensagemInbox:jest.fn(),salvarConversaComoLead:jest.fn(),adicionarProspecto:jest.fn(),adicionarNotaInbox:jest.fn(),atualizarLeadInbox:jest.fn(),getMidiaInbox:jest.fn(),getLeadInbox:jest.fn(),aplicarEtiquetaInbox:jest.fn(),removerEtiquetaInbox:jest.fn(),concluirAtendimentoInbox:jest.fn(),atribuirResponsavelInbox:jest.fn(),salvarRetornoInbox:jest.fn(),alterarEstagioInbox:jest.fn()}));
jest.mock('@/app/actions/funil',()=>({retomarAutomacao:jest.fn()}));
jest.mock('@/components/admin/crm-etiqueta-editor',()=>({CRMEtiquetaEditor:()=>null}));
const jid='5511990000000@s.whatsapp.net';
const lead={id:1,remote_jid:jid,telefone:'5511990000000',nome:'Delivery Fictício',estagio:'lead_frio',ativo:true,bloqueado:false,consentimento_status:'concedido',opt_out_em:null,automacao_pausada_em:null,atendimento_pendente_em:null,ultima_interacao:null,etiquetas:[]};
const sendMock=jest.fn();
const row={jid,alias:null,nome:lead.nome,telefone:lead.telefone,lead,preview:'Teste',at:'2026-12-29T19:58:00Z',unread:0,fromMe:false,atendimento:{responsavel:null,retorno:null}};
beforeEach(()=>{
 jest.clearAllMocks();
 (getInbox as jest.Mock).mockResolvedValue({success:true,rows:[row],pages:1,total:1,state:'open',team:[],mine:'fixture',counts:{unread:0,reply:0,due:0},providerWarning:null,metaWarning:null});
 (global.fetch as jest.Mock).mockImplementation(async(_url,options)=>{
   const input=JSON.parse(options.body);
   if(input.op==='history')return {headers:{get:()=> 'application/json'},json:async()=>({success:true,messages:[],hasMore:false,warning:null})};
   return {headers:{get:()=> 'application/json'},json:()=>sendMock()};
 });
 (getEtiquetasInbox as jest.Mock).mockResolvedValue({success:true,etiquetas:[],mensagens:[],regras:[],rulesAvailable:true,templatesAvailable:true});
 (getNotasInbox as jest.Mock).mockResolvedValue({success:true,notas:[]});
 if(!global.crypto.randomUUID)Object.defineProperty(global.crypto,'randomUUID',{value:()=> '12345678-1234-4321-8234-123456789012',configurable:true});
});
async function open(){
 render(<InboxPage operator/>);
 fireEvent.click(await screen.findByRole('button',{name:/Delivery Fictício/}));
 return await screen.findByRole('textbox',{name:'Mensagem'});
}
test('outgoing message appears immediately with honest pending status, then reflects confirmed provider result',async()=>{
 let complete!:(value:unknown)=>void;
 sendMock.mockImplementation(()=>new Promise(r=>complete=r));
 const editor=await open();
 fireEvent.change(editor,{target:{value:'Mensagem fictícia'}});
 fireEvent.click(screen.getByRole('button',{name:'Enviar mensagem'}));
 expect(screen.getByText('Mensagem fictícia')).toBeVisible();
 expect(screen.getByText('Enviando…')).toBeVisible();
 await waitFor(()=>expect(sendMock).toHaveBeenCalledTimes(1));
 expect(screen.getByRole('button',{name:'Enviar mensagem'})).toBeDisabled();
 await act(async()=>complete({success:true,id:'provider-fixture',status:'PENDING',texto:'Mensagem fictícia',kind:'texto',media:false}));
 await waitFor(()=>expect(screen.queryByText('Enviando…')).not.toBeInTheDocument());
 expect(screen.getAllByText('Mensagem fictícia')).toHaveLength(1);
 expect(editor).toHaveValue('');
});
test('a rejected send restores the draft, never shows a successful bubble',async()=>{
 let complete!:(value:unknown)=>void;
 sendMock.mockImplementation(()=>new Promise(r=>complete=r));
 const editor=await open();
 fireEvent.change(editor,{target:{value:'Outro teste'}});
 fireEvent.click(screen.getByRole('button',{name:'Enviar mensagem'}));
 expect(screen.getByText('Enviando…')).toBeVisible();
 await waitFor(()=>expect(sendMock).toHaveBeenCalledTimes(1));
 await act(async()=>complete({success:false,error:'Contato indisponível.'}));
 await waitFor(()=>expect(screen.getByText('Contato indisponível.')).toBeVisible());
 expect(screen.queryByText('Enviando…')).not.toBeInTheDocument();
 expect(editor).toHaveValue('Outro teste');
 expect(screen.queryAllByText('Outro teste')).toEqual([editor]);
});
