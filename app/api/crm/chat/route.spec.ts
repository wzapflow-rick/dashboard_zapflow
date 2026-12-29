/** @jest-environment node */
import {POST} from './route';
import {enviarMensagemInbox,getConversaInbox} from '@/app/actions/crm-inbox';
jest.mock('next/server',()=>({NextResponse:{json:(body:unknown,init?:ResponseInit)=>({status:init?.status??200,json:async()=>body})}}));
jest.mock('@/app/actions/crm-inbox',()=>({enviarMensagemInbox:jest.fn(),getConversaInbox:jest.fn()}));
const jid='5511990000000@s.whatsapp.net';
const url='https://crm.example/api/crm/chat';
const req=(body:unknown,origin='https://crm.example')=>({url,headers:new Headers({origin,'content-type':'application/json'}),text:async()=>JSON.stringify(body)})as Request;
beforeEach(()=>{jest.resetAllMocks();(enviarMensagemInbox as jest.Mock).mockResolvedValue({success:true,id:'fixture'});(getConversaInbox as jest.Mock).mockResolvedValue({success:true,messages:[]})});
test('history fetch reuses authorized history action; text fetch reuses guarded send action',async()=>{
 expect((await POST(req({op:'history',jid,leadId:1,page:1}))).status).toBe(200);
 expect(getConversaInbox).toHaveBeenCalledWith(jid,1,1);
 const requestId='12345678-1234-4321-8234-123456789012';
 expect((await POST(req({op:'send',jid,leadId:1,texto:'fixture',requestId}))).status).toBe(200);
 expect(enviarMensagemInbox).toHaveBeenCalledWith({jid,leadId:1,texto:'fixture',requestId});
});
test('cross-origin and unauthorized requests cannot initiate a new send',async()=>{
 expect((await POST(req({op:'send',jid,leadId:1,texto:'fixture',requestId:'fixture'},'https://evil.example'))).status).toBe(403);
 expect(enviarMensagemInbox).not.toHaveBeenCalled();
 (enviarMensagemInbox as jest.Mock).mockRejectedValue(new Error('Não autorizado'));
 expect((await POST(req({op:'send',jid,leadId:1,texto:'fixture',requestId:'fixture'}))).status).toBe(401);
});
test('unknown failure after dispatch retains uncertainty instead of encouraging automatic retry',async()=>{
 (enviarMensagemInbox as jest.Mock).mockRejectedValue(new Error('unknown'));
 const r=await POST(req({op:'send',jid,leadId:1,texto:'fixture',requestId:'fixture'}));
 expect(r.status).toBe(500);expect(await r.json()).toMatchObject({success:false,uncertain:true});
});
