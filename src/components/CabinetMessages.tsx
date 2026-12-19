import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import { loadCabinetContacts, loadMessages, sendCabinetMessage } from '../lib/backend';
import type { MessageRecord } from '../lib/backend';
import { supabase } from '../lib/supabase';

type Contact={id:string;name:string;role:string};
export function CabinetMessages({admin,remote,userId,notify}:{admin:boolean;remote:boolean;userId:string;notify:(s:string)=>void}) {
  const [contacts,setContacts]=useState<Contact[]>([]);
  const [messages,setMessages]=useState<MessageRecord[]>([]);
  const [peer,setPeer]=useState('');
  const [draft,setDraft]=useState('');
  const [loading,setLoading]=useState(true);
  const [sending,setSending]=useState(false);
  useEffect(()=>{let active=true;
    if(!remote){setContacts([]);setMessages([]);setLoading(false);return;}
    Promise.all([loadMessages(),admin?loadCabinetContacts():Promise.resolve([])]).then(([rows,people])=>{
      if(!active)return;setMessages(rows);setContacts(people);setPeer(old=>people.some(p=>p.id===old)?old:(rows[0]?.peerId||people[0]?.id||''));
    }).catch(e=>{if(active)notify(e instanceof Error?e.message:'Chargement impossible.');}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[remote,admin,userId]);
  useEffect(()=>{if(!remote)return;
    const client=supabase;
    if(!client)return;
    let active=true;
    const refresh=()=>void loadMessages().then(rows=>{if(active)setMessages(rows);}).catch(()=>{});
    const channel=client.channel('cabinet-chat-'+userId).on('postgres_changes',{event:'INSERT',schema:'public',table:'messages'},refresh).subscribe();
    const timer=window.setInterval(refresh,15000);
    return()=>{active=false;window.clearInterval(timer);void client.removeChannel(channel);};
  },[remote,userId]);
  const submit=async(e:FormEvent)=>{e.preventDefault();const content=draft.trim();if(!content||sending||(admin&&!peer))return;
    setSending(true);
    try{if(remote){await sendCabinetMessage(content,admin?peer:undefined);setMessages(await loadMessages());}
      else setMessages(old=>[...old,{id:String(Date.now()),senderId:userId,recipientId:peer,peerId:peer,content,date:new Date().toISOString(),mine:true,sender:'Moi',recipient:'Cabinet Ya Salam'}]);
      setDraft('');notify('Message envoyé.');
    }catch(err){notify(err instanceof Error?err.message:'Envoi impossible.');}finally{setSending(false);}
  };
  const shown=admin?messages.filter(m=>m.peerId===peer):messages;
  return <><div className="page-intro"><div className="eyebrow">ÉCHANGES AVEC LE CABINET</div><h1>Messages</h1>
    <p>{admin?'Échangez avec les patients et les médecins du cabinet.':'Votre conversation avec l’administration du cabinet.'}</p></div>
    <div className="panel message-panel"><div className="message-contact"><div className="avatar pale">{admin?'AC':'CY'}</div>
      <div><b>{admin?(contacts.find(p=>p.id===peer)?.name||'Choisir un contact'):'Cabinet Ya Salam'}</b><small>{admin?'Conversation du cabinet':'Administration du cabinet'}</small></div>
      {admin&&<select aria-label="Choisir un patient ou un médecin" value={peer} onChange={e=>{setPeer(e.target.value);setDraft('');}}>
        <option value="">Choisir un contact</option>{contacts.map(p=><option key={p.id} value={p.id}>{p.name} · {p.role==='medecin'?'Médecin':'Patient'}</option>)}</select>}
    </div>
    <div className="conversation" aria-live="polite">{loading?<p>Chargement…</p>:shown.length?shown.map(m=><div key={m.id} className={'bubble '+(m.mine?'sent':'received')}>{m.content}<small>{new Intl.DateTimeFormat('fr-FR',{timeZone:'Africa/Dakar',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(m.date))}</small></div>):<p>Aucun message pour le moment.</p>}</div>
    <form className="compose" onSubmit={submit}><input value={draft} onChange={e=>setDraft(e.target.value)} maxLength={4000} required placeholder="Écrivez votre message…"/>
      <button className="btn primary" disabled={sending||(admin&&!peer)||!draft.trim()}>Envoyer <ArrowRight size={15}/></button></form>
    </div></>;
}
