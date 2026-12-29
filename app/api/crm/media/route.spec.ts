/** @jest-environment node */
import {POST} from './route';
import {readCrmAccess} from '@/lib/crm-operator-session';
import {enviarMensagemInbox} from '@/app/actions/crm-inbox';
jest.mock('next/server',()=>({NextResponse:{json:(body:unknown,init?:ResponseInit)=>({status:init?.status??200,json:async()=>body})}}));
jest.mock('@/lib/crm-operator-session',()=>({readCrmAccess:jest.fn()}));
jest.mock('@/app/actions/crm-inbox',()=>({enviarMensagemInbox:jest.fn()}));
const url='https://crm.example/api/crm/media';
const makeRequest=(origin='https://crm.example',file?:File)=>{
 const form=new FormData();form.set('leadId','1');form.set('jid','5511990000000@s.whatsapp.net');form.set('texto','');form.set('requestId','12345678-1234-4321-8234-123456789012');form.set('arquivo',file??new File([Uint8Array.from([137,80,78,71,13,10,26,10])],'foto.png',{type:'image/png'}));
 return {url,headers:new Headers({origin,'content-type':'multipart/form-data; boundary=fixture'}),formData:async()=>form} as Request;
};
beforeEach(()=>{jest.clearAllMocks();(readCrmAccess as jest.Mock).mockResolvedValue({role:'operator',username:'fixture'});(enviarMensagemInbox as jest.Mock).mockResolvedValue({success:true,id:'test'});});
test('unauthenticated or cross-origin requests never reach send action',async()=>{
 expect((await POST(makeRequest('https://evil.example'))).status).toBe(403);
 (readCrmAccess as jest.Mock).mockResolvedValue(null);
 expect((await POST(makeRequest())).status).toBe(401);
 expect(enviarMensagemInbox).not.toHaveBeenCalled();
});
test('authenticated upload passes bounded bytes to existing manual action',async()=>{
 const r=await POST(makeRequest());expect(r.status).toBe(200);
 expect(enviarMensagemInbox).toHaveBeenCalledWith(expect.objectContaining({leadId:1,midia:{nome:'foto.png',mime:'image/png',base64:'iVBORw0KGgo='}}));
});
test('large file is rejected before the send action',async()=>{
 expect((await POST(makeRequest('https://crm.example',new File([new Uint8Array(3*1024*1024+1)],'video.mp4',{type:'video/mp4'})))).status).toBe(400);
 expect(enviarMensagemInbox).not.toHaveBeenCalled();
});
