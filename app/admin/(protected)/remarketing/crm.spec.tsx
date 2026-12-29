import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import InboxPage from '@/components/admin/crm-inbox';
import {getInbox,getConversaInbox,getEtiquetasInbox,getNotasInbox,adicionarNotaInbox,enviarMensagemInbox,salvarConversaComoLead,adicionarProspecto,atribuirResponsavelInbox,salvarRetornoInbox,alterarEstagioInbox,aplicarEtiquetaInbox,getLeadInbox} from '@/app/actions/crm-inbox';
jest.mock('@/app/actions/crm-inbox',()=>({getInbox:jest.fn(),getConversaInbox:jest.fn(),getEtiquetasInbox:jest.fn(),getNotasInbox:jest.fn(),adicionarNotaInbox:jest.fn(),enviarMensagemInbox:jest.fn(),salvarConversaComoLead:jest.fn(),adicionarProspecto:jest.fn(),getLeadInbox:jest.fn(),aplicarEtiquetaInbox:jest.fn(),removerEtiquetaInbox:jest.fn(),concluirAtendimentoInbox:jest.fn(),getMidiaInbox:jest.fn(),atribuirResponsavelInbox:jest.fn(),salvarRetornoInbox:jest.fn(),alterarEstagioInbox:jest.fn()}));
jest.mock('@/app/actions/funil',()=>({moverContatoEstagio:jest.fn(),retomarAutomacao:jest.fn()}));
jest.mock('@/app/actions/crm',()=>({salvarEtiquetaCRM:jest.fn()}));
const lead={id:12,nome:'Pizzaria Teste',telefone:'5511980000000',estagio:'lead_morno',etiquetas:[],ativo:true,bloqueado:false,consentimento_status:'concedido',remote_jid:'5511980000000@s.whatsapp.net'};
const row={jid:lead.remote_jid,nome:lead.nome,telefone:lead.telefone,preview:'Gostaria de testar',unread:1,lead,at:'2026-12-29T01:00:00Z'};
beforeEach(()=>{
 jest.resetAllMocks();
 (getInbox as jest.Mock).mockResolvedValue({success:true,state:'open',rows:[row],total:1,pages:1,team:[{key:'admin',nome:'Administrador'},{key:'operator:colega',nome:'colega'}],mine:'admin',counts:{unread:1,reply:1,due:0}});
 (getConversaInbox as jest.Mock).mockResolvedValue({success:true,messages:[{id:'1',jid:row.jid,fromMe:false,text:'Gostaria de testar',at:'2026-12-29T01:00:00Z',media:false}],hasMore:false});
 (getEtiquetasInbox as jest.Mock).mockResolvedValue({success:true,etiquetas:[],mensagens:[],regras:[]});
 (getNotasInbox as jest.Mock).mockResolvedValue({success:true,notas:[]});
 (adicionarNotaInbox as jest.Mock).mockResolvedValue({success:true});
 (enviarMensagemInbox as jest.Mock).mockResolvedValue({success:true,id:'2',status:'PENDING',texto:'Olá!'});
 (atribuirResponsavelInbox as jest.Mock).mockResolvedValue({success:true,responsavel:{key:'operator:colega',nome:'colega'}});
 (salvarRetornoInbox as jest.Mock).mockResolvedValue({success:true,retorno:{em:'2027-01-02T12:00:00Z',nota:'Mostrar demo'}});
 (adicionarProspecto as jest.Mock).mockResolvedValue({success:true,jid:row.jid,lead});
 Object.defineProperty(HTMLElement.prototype,'scrollHeight',{configurable:true,get:()=>0});
 window.confirm=jest.fn(()=>true);
 HTMLElement.prototype.scrollIntoView=jest.fn();
 (global.fetch as jest.Mock).mockImplementation(async (_url,options)=>{
   const body=JSON.parse(options.body);
   const result=body.op==='history'?await (getConversaInbox as jest.Mock)(body.jid,body.leadId,body.page):await (enviarMensagemInbox as jest.Mock)(body);
   return {headers:{get:()=> 'application/json'},json:async()=>result};
 });

});
afterEach(cleanup);
test('Inbox opens live conversation and sends only after explicit operator action',async()=>{
 render(<InboxPage/>);
 expect(await screen.findByText('Conectado')).toBeInTheDocument();
 fireEvent.click(await screen.findByRole('button',{name:/Pizzaria Teste/}));
 await screen.findByRole('textbox',{name:'Mensagem'});
 expect(enviarMensagemInbox).not.toHaveBeenCalled();
 fireEvent.change(screen.getByRole('textbox',{name:'Mensagem'}),{target:{value:'Olá!'}});
 fireEvent.click(screen.getByRole('button',{name:'Enviar mensagem'}));
 await waitFor(()=>expect(enviarMensagemInbox).toHaveBeenCalledWith(expect.objectContaining({leadId:12,jid:row.jid,texto:'Olá!'})));
});
test('operator records feedback without seeing controls for configuration',async()=>{
 render(<InboxPage operator/>);
 fireEvent.click(await screen.findByRole('button',{name:/Pizzaria Teste/}));
 expect(screen.queryByRole('button',{name:'Criar etiqueta'})).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Detalhes do lead'}));
 fireEvent.change(screen.getByLabelText('Tipo da nota'),{target:{value:'Feedback'}});
 fireEvent.change(screen.getByLabelText('Nota interna'),{target:{value:'Prefere pedidos sem comissão'}});
 fireEvent.click(screen.getByRole('button',{name:'Salvar nota interna'}));
 await waitFor(()=>expect(adicionarNotaInbox).toHaveBeenCalledWith(12,'Feedback','Prefere pedidos sem comissão'));
 expect(screen.queryByRole('button',{name:'Retomar automações'})).not.toBeInTheDocument();
});
test('new lead does not send message on registration',async()=>{
 render(<InboxPage/>);
 await screen.findByText('Conectado');
 fireEvent.click(screen.getByRole('button',{name:'Novo lead'}));
 fireEvent.change(screen.getByLabelText('Nome do negócio'),{target:{value:'Pizzaria Teste'}});
 fireEvent.change(screen.getByLabelText('Telefone com DDD'),{target:{value:'11980000000'}});
 fireEvent.click(screen.getByRole('button',{name:'Adicionar e abrir conversa'}));
 await waitFor(()=>expect(adicionarProspecto).toHaveBeenCalledWith({nome:'Pizzaria Teste',telefone:'11980000000'}));
 expect(enviarMensagemInbox).not.toHaveBeenCalled();
});

test('quick reply inserts editable content without sending',async()=>{
 render(<InboxPage/>);fireEvent.click(await screen.findByRole('button',{name:/Pizzaria Teste/}));
 fireEvent.click(screen.getByRole('button',{name:'Respostas rápidas'}));
 fireEvent.click(screen.getByRole('button',{name:/Como funciona/}));
 expect((screen.getByRole('textbox',{name:'Mensagem'}) as HTMLTextAreaElement).value).toContain('ZapFlash');
 expect(enviarMensagemInbox).not.toHaveBeenCalled();
});
test('assignment and reminders are explicit internal actions',async()=>{
 render(<InboxPage/>);fireEvent.click(await screen.findByRole('button',{name:/Pizzaria Teste/}));
 fireEvent.click(screen.getByRole('button',{name:'Responsável pelo atendimento'}));
 fireEvent.click(screen.getByRole('button',{name:'colega'}));
 await waitFor(()=>expect(atribuirResponsavelInbox).toHaveBeenCalledWith(12,'operator:colega'));
 fireEvent.click(screen.getByRole('button',{name:'Lembrete de retorno'}));
 fireEvent.change(screen.getByLabelText('Motivo do retorno'),{target:{value:'Mostrar demo'}});
 fireEvent.click(screen.getByRole('button',{name:'Salvar lembrete'}));
 await waitFor(()=>expect(salvarRetornoInbox).toHaveBeenCalledWith(12,expect.any(String),'Mostrar demo'));
 expect(enviarMensagemInbox).not.toHaveBeenCalled();
});
test('filters are applied to complete inbox on server',async()=>{
 render(<InboxPage/>);await screen.findByText('Conectado');
 fireEvent.click(screen.getByRole('button',{name:/A responder/}));
 await waitFor(()=>expect(getInbox).toHaveBeenCalledWith(expect.objectContaining({filter:'reply'})));
 fireEvent.click(screen.getByRole('button',{name:'Mais filtros'}));
 fireEvent.change(screen.getByLabelText('Filtrar por responsável'),{target:{value:'operator:colega'}});
 await waitFor(()=>expect(getInbox).toHaveBeenCalledWith(expect.objectContaining({responsavel:'operator:colega'})));
});

test('existing lead stages and custom tags are available to an operator without creating duplicates',async()=>{
 (getEtiquetasInbox as jest.Mock).mockResolvedValue({success:true,etiquetas:[{id:7,nome:'VIP existente',cor:'#22c55e',ativo:true},{id:8,nome:'Etiqueta antiga',cor:'#64748b',ativo:false}],mensagens:[],regras:[],rulesAvailable:true,templatesAvailable:true});
 (alterarEstagioInbox as jest.Mock).mockResolvedValue({success:true,alterado:true});
 (getLeadInbox as jest.Mock).mockResolvedValue({success:true,lead:{...lead,estagio:'lead_quente'}});
 render(<InboxPage operator/>);fireEvent.click(await screen.findByRole('button',{name:/Pizzaria Teste/}));
 fireEvent.click(screen.getByRole('button',{name:'Classificar lead e etiquetas'}));
 expect(await screen.findByRole('button',{name:'Lead frio'})).toBeEnabled();
 expect(screen.getByRole('button',{name:'Lead morno'})).toHaveAttribute('aria-pressed','true');
 expect(screen.getByRole('button',{name:'VIP existente'})).toBeEnabled();
 expect(screen.getByRole('button',{name:/Etiqueta antiga/})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Lead quente'}));
 await waitFor(()=>expect(alterarEstagioInbox).toHaveBeenCalledWith(12,'lead_quente',true));
 expect(aplicarEtiquetaInbox).not.toHaveBeenCalled();
 expect(enviarMensagemInbox).not.toHaveBeenCalled();
});
test('failed catalog is not presented as no tags; stages remain available',async()=>{
 (getEtiquetasInbox as jest.Mock).mockResolvedValue({success:false,error:'Não foi possível carregar as etiquetas cadastradas. Tente novamente.'});
 render(<InboxPage/>);fireEvent.click(await screen.findByRole('button',{name:/Pizzaria Teste/}));
 fireEvent.click(screen.getByRole('button',{name:'Classificar lead e etiquetas'}));
 expect(await screen.findByText(/Não foi possível carregar as etiquetas cadastradas/)).toBeInTheDocument();
 expect(screen.queryByText(/Nenhuma etiqueta personalizada cadastrada/)).not.toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Criar etiqueta na ficha'})).not.toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Lead frio'})).toBeEnabled();
});
test('partial failure still shows existing active tags, but blocks unconfirmed automation',async()=>{
 (getEtiquetasInbox as jest.Mock).mockResolvedValue({success:true,etiquetas:[{id:9,nome:'Lead antigo',cor:'#22c55e',ativo:true}],mensagens:[],regras:[],rulesAvailable:false,templatesAvailable:false});
 render(<InboxPage/>);fireEvent.click(await screen.findByRole('button',{name:/Pizzaria Teste/}));
 fireEvent.click(screen.getByRole('button',{name:'Classificar lead e etiquetas'}));
 expect(await screen.findByRole('button',{name:'Lead antigo'})).toBeDisabled();
 expect(screen.getByText(/As etiquetas foram carregadas, mas as automações não/)).toBeInTheDocument();
 expect(screen.queryByText(/Nenhuma etiqueta personalizada cadastrada/)).not.toBeInTheDocument();
});

test('mobile notes shortcut opens the contact record without sending',async()=>{
 render(<InboxPage operator/>);
 fireEvent.click(await screen.findByRole('button',{name:/Pizzaria Teste/}));
 fireEvent.click(screen.getByRole('button',{name:'Mais opções'}));
 fireEvent.click(screen.getByRole('button',{name:'Registrar aprendizado'}));
 expect(screen.getByRole('textbox',{name:'Nota interna'})).toBeInTheDocument();
 expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalled();
 expect(enviarMensagemInbox).not.toHaveBeenCalled();
});
