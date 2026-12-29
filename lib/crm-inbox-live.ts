import type {ConversationMessage} from './crm-inbox-types';

// Poll only the selected conversation; recent activity gets a shorter interval.
export const CRM_CHAT_ACTIVE_MS=3500;
export const CRM_CHAT_IDLE_MS=8000;
export const CRM_CHAT_ACTIVE_WINDOW_MS=120000;
export function chatPollDelay(now:number,lastActivity:number){return now-lastActivity<CRM_CHAT_ACTIVE_WINDOW_MS?CRM_CHAT_ACTIVE_MS:CRM_CHAT_IDLE_MS}
function messageEqual(a:ConversationMessage,b:ConversationMessage){
 return a.id===b.id&&a.jid===b.jid&&a.alias===b.alias&&a.fromMe===b.fromMe&&a.text===b.text&&a.kind===b.kind&&a.at===b.at&&a.status===b.status&&a.media===b.media&&a.local===b.local&&a.autor===b.autor&&a.pending===b.pending&&a.uncertain===b.uncertain;
}
export function mergeConversationMessages(previous:ConversationMessage[],incoming:ConversationMessage[],options:{merge:boolean;removeResolvedPending:boolean}){
 const old=new Map(previous.map(m=>[m.id,m]));
 const map=options.merge?new Map(old):new Map<string,ConversationMessage>();
 const seen=new Set(incoming.map(m=>m.id));
 for(const m of incoming){const existing=old.get(m.id);map.set(m.id,existing&&messageEqual(existing,m)?existing:m)}
 if(options.removeResolvedPending)for(const [id,m] of map)if(m.pending&&!seen.has(id))map.delete(id);
 const next=[...map.values()].sort((a,b)=>String(a.at||'').localeCompare(String(b.at||'')));
 return next.length===previous.length&&next.every((v,i)=>v===previous[i])?previous:next;
}
