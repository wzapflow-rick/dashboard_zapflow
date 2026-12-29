/** @jest-environment node */
import {chatPollDelay,mergeConversationMessages,CRM_CHAT_ACTIVE_MS,CRM_CHAT_IDLE_MS,CRM_CHAT_ACTIVE_WINDOW_MS} from './crm-inbox-live';
import type {ConversationMessage} from './crm-inbox-types';
const msg=(id:string,extra:Partial<ConversationMessage>={}):ConversationMessage=>({id,jid:'5511990000000@s.whatsapp.net',alias:null,fromMe:true,text:'fixture',kind:'texto',at:'2026-12-29T19:58:00Z',status:'PENDING',media:false,...extra});
test('recent active conversation polls faster and backs off when idle',()=>{
 expect(chatPollDelay(1000,1000)).toBe(CRM_CHAT_ACTIVE_MS);
 expect(chatPollDelay(CRM_CHAT_ACTIVE_WINDOW_MS+1000,1000)).toBe(CRM_CHAT_IDLE_MS);
 expect(CRM_CHAT_ACTIVE_MS).toBeLessThan(CRM_CHAT_IDLE_MS);
});
test('unchanged provider results preserve message and array identity',()=>{
 const old=[msg('a'),msg('b')];
 expect(mergeConversationMessages(old,old.map(m=>({...m})),{merge:true,removeResolvedPending:true})).toBe(old);
});
test('new messages merge, existing status advances, duplicates are not added',()=>{
 const old=[msg('a'),msg('b')];
 const r=mergeConversationMessages(old,[msg('b',{status:'DELIVERY_ACK'}),msg('c',{at:'2026-12-29T19:58:01Z'})],{merge:true,removeResolvedPending:true});
 expect(r.map(m=>m.id)).toEqual(['a','b','c']);expect(r[0]).toBe(old[0]);expect(r[1].status).toBe('DELIVERY_ACK');
});
test('confirmed provider result removes vanished local pending, but no removal on provider failure',()=>{
 const old=[msg('local-pending',{pending:true}),msg('confirmed')];
 expect(mergeConversationMessages(old,[msg('confirmed')],{merge:true,removeResolvedPending:true}).map(m=>m.id)).toEqual(['confirmed']);
 expect(mergeConversationMessages(old,[],{merge:true,removeResolvedPending:false})).toBe(old);
});
