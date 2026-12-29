/** @jest-environment node */
import {parseChats,parseMessages,parseMessage,inboxMessages,inboxConnection,verificarNumero} from './crm-inbox-evolution';
const jid='5511991112222@s.whatsapp.net',lid='12345678901234@lid',other='5511988877777@s.whatsapp.net';
const msg=(j:string,id:string,fromMe=false,alt?:string)=>({key:{id,remoteJid:j,fromMe,remoteJidAlt:alt},message:{conversation:'Olá '+id},messageTimestamp:1798516000});
test('only private conversations and correctly linked alternates are rendered',()=>{
 const rows=parseChats([{remoteJid:jid,pushName:'Pizzaria',lastMessage:msg(jid,'valid')},{remoteJid:lid,lastMessage:msg(lid,'lid',false,jid)},{remoteJid:'123@g.us',lastMessage:msg('123@g.us','group')},{remoteJid:other,lastMessage:msg(jid,'wrong')}]);
 expect(rows).toHaveLength(3);
 expect(rows.find(r=>r.jid===lid)).toMatchObject({telefone:'5511991112222',alias:jid});
 expect(rows.find(r=>r.jid===other)?.preview).toBe('');
});
test('filters even badly scoped Evolution result before user sees it; supports paginated records',()=>{
 const r=parseMessages({messages:{pages:2,records:[msg(jid,'1'),msg(other,'2'),msg(lid,'3',true,jid),msg(jid,'1')]}},jid,1,50);
 expect(r.messages.map(x=>x.id)).toEqual(['1','3']);expect(r.hasMore).toBe(true);
});
test('view-once content does not expose media, metadata or body',()=>{
 const result=parseMessage({...msg(jid,'1'),message:{viewOnceMessage:{message:{imageMessage:{caption:'private'}}}}});
 expect(result).toMatchObject({media:false,text:'Mensagem de visualização única'});
});
test('fixed account, correct nested filter and no arbitrary instance',async()=>{
 process.env.EVOLUTION_API_KEY='fixture-only';
 process.env.EVOLUTION_API_URL='http://127.0.0.1:12345';
 const f=jest.spyOn(global,'fetch').mockResolvedValueOnce(new Response({messages:{records:[msg(jid,'1')],pages:1}} as any)).mockResolvedValueOnce(new Response({instance:{state:'open'}} as any)).mockResolvedValueOnce(new Response([{exists:true,jid}] as any));
 try{
  expect((await inboxMessages(jid)).messages).toHaveLength(1);
  const [url,opts]=f.mock.calls[0];expect(url).toBe('http://127.0.0.1:12345/chat/findMessages/zapflow_ativacao');expect(JSON.parse(opts!.body as string)).toMatchObject({where:{key:{remoteJid:jid}},page:1,offset:50});
  expect(await inboxConnection()).toBe('open');expect(await verificarNumero('11991112222')).toMatchObject({jid});
 }finally{f.mockRestore();delete process.env.EVOLUTION_API_KEY;delete process.env.EVOLUTION_API_URL;}
});
