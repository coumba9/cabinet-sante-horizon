import { useState } from 'react';
import { Clock3, Plus } from 'lucide-react';
import { dakarDay, dakarInput, dakarLabel, dakarTime, slotCount, availabilitySlots } from '../lib/availability';
import { deleteAvailability, editDoctorAvailability, setDoctorAvailabilityOpen, setDoctorSlotOpen } from '../lib/backend';
import type { AvailabilityRecord, AppointmentRecord } from '../lib/backend';

type Props = {
  ranges: AvailabilityRecord[];
  appointments: (Pick<AppointmentRecord, 'specialty'|'date'|'time'|'status'|'patient'|'phone'> & {id:string|number})[];
  specialty?: number;
  remote: boolean;
  onRefresh: () => Promise<void>;
  onLocalChange: (ranges: AvailabilityRecord[]) => void;
  onAdd: () => void;
  onImpediment: (range: AvailabilityRecord) => void;
  notify: (message: string) => void;
};

export function DoctorAvailabilities({ranges, appointments, specialty, remote, onRefresh, onLocalChange, onAdd, onImpediment, notify}: Props) {
  const [tab,setTab]=useState<'upcoming'|'past'>('upcoming');
  const [detail,setDetail]=useState<string|null>(null);
  const [editing,setEditing]=useState<AvailabilityRecord|null>(null);
  const [confirm,setConfirm]=useState<{range:AvailabilityRecord;open:boolean;slot?:string}|null>(null);
  const [busy,setBusy]=useState(false);
  const [choosing,setChoosing]=useState(false);
  const [removing,setRemoving]=useState<AvailabilityRecord|null>(null);
  const now=Date.now();
  const upcoming=(a:AvailabilityRecord)=>new Date(a.end).getTime()>now;
  const shown=ranges.filter(a=>tab==='upcoming'?upcoming(a):!upcoming(a)).sort((a,b)=>tab==='upcoming'?Date.parse(a.start)-Date.parse(b.start):Date.parse(b.start)-Date.parse(a.start));
  const selected=ranges.find(a=>a.id===detail);
  const slots=(a:AvailabilityRecord)=>availabilitySlots(a,appointments,specialty);
  const booked=(a:AvailabilityRecord)=>slots(a).reduce((total,s)=>total+s.bookings.length,0);
  const state=(a:AvailabilityRecord)=>!upcoming(a)?'Passée':a.reason?'Empêchement':a.status==='actif'?'Ouverte':'Bloquée';
  const sameDay=(a:AvailabilityRecord)=>dakarDay(a.start)===dakarDay(a.end);
  const run=async(work:()=>Promise<void>,message:string)=>{
    if(busy)return;
    setBusy(true);
    try { await work(); if(remote)await onRefresh(); notify(message); }
    catch(e){notify(e instanceof Error?e.message:'Modification impossible.');}
    finally{setBusy(false);}
  };
  const changeOpen=()=>{if(!confirm)return;const {range,open,slot}=confirm;
    void run(async()=>{
      if(remote){if(slot)await setDoctorSlotOpen(range.id,slot,open);else await setDoctorAvailabilityOpen(range.id,open);}
      else if(!slot)onLocalChange(ranges.map(a=>a.id===range.id?{...a,status:open?'actif':'bloqué'}:a));
      else {
        const start=Date.parse(slot), end=start+range.duration*60000, pieces:AvailabilityRecord[]=[];
        if(Date.parse(range.start)<start)pieces.push({...range,end:slot});
        pieces.push({...range,id:range.id+'-slot',start:slot,end:new Date(end).toISOString(),status:open?'actif':'bloqué'});
        if(end<Date.parse(range.end))pieces.push({...range,id:range.id+'-after',start:new Date(end).toISOString()});
        onLocalChange([...ranges.filter(a=>a.id!==range.id),...pieces]);setDetail(null);
      }
      setConfirm(null); if(slot)setDetail(null);
    },open?'Créneau libéré.':'Créneau bloqué.');
  };
  const saveEdit=(e:React.FormEvent<HTMLFormElement>)=>{e.preventDefault();if(!editing)return;
    const f=new FormData(e.currentTarget), day=String(f.get('day')), start=dakarInput(day,String(f.get('start'))), end=dakarInput(day,String(f.get('end'))), duration=Number(f.get('duration'));
    if(Date.parse(start)<=now||Date.parse(end)-Date.parse(start)<duration*60000){notify('Choisissez une plage future contenant au moins un créneau.');return;}
    if(booked(editing)>0){notify('Cette plage contient des rendez-vous. Déclarez un empêchement.');return;}
    if(ranges.some(a=>a.id!==editing.id && a.status!=='libéré' && Date.parse(a.start)<Date.parse(end)&&Date.parse(a.end)>Date.parse(start))){notify('Cette plage chevauche une disponibilité existante.');return;}
    const a=editing;
    void run(async()=>{if(remote)await editDoctorAvailability(a.id,start,end,duration);else onLocalChange(ranges.map(x=>x.id===a.id?{...x,start,end,duration}:x));setEditing(null);},'Disponibilité modifiée.');
  };
  return <>
    <div className="page-intro intro-row"><div><div className="eyebrow">ORGANISATION DU CABINET</div><h1>Mes disponibilités</h1><p>Consultez vos plages et leurs créneaux, à l’heure de Dakar.</p></div>
      <button className="btn primary" onClick={onAdd}><Plus size={16}/> Ajouter une disponibilité</button></div>
    <div className="availability-toolbar"><div className="availability-tabs" aria-label="Période">
      <button className={tab==='upcoming'?'selected':''} onClick={()=>{setTab('upcoming');setDetail(null);}}>À venir</button>
      <button className={tab==='past'?'selected':''} onClick={()=>{setTab('past');setDetail(null);}}>Passées</button>
    </div><button className="btn outline" onClick={()=>setChoosing(true)}>Déclarer un empêchement</button></div>
    <div className="availability-grid">{shown.map(a=><article key={a.id} className="availability-card availability-new">
      <button className="availability-summary" onClick={()=>setDetail(a.id)} aria-label={'Voir les créneaux du '+dakarLabel(a.start)}>
        <span className="availability-card-date">{dakarLabel(a.start)}{!sameDay(a)&&' – '+dakarLabel(a.end)}</span>
        <span className="availability-card-time"><Clock3 size={16}/> {dakarTime(a.start)} – {dakarTime(a.end)}</span>
        <span>{slotCount(a)} créneaux · {a.duration} min</span>
        <span className={'availability-status '+(state(a)==='Ouverte'?'active':'blocked')}>{state(a)}</span>
        <span>{slots(a).filter(s=>s.bookings.length>0).length} / {slotCount(a)} créneaux avec réservation</span>
        <span>{booked(a)} rendez-vous de la spécialité</span>
        {!sameDay(a)&&<span className="availability-warning">Plage sur plusieurs jours. Les créneaux sont calculés en continu. Vérifiez les dates avant de modifier.</span>}
        {(Date.parse(a.end)-Date.parse(a.start))%(a.duration*60000)>0&&<span>{Math.floor(((Date.parse(a.end)-Date.parse(a.start))%(a.duration*60000))/60000)} min restantes non utilisées</span>}
        {a.reason&&<span>Motif : {a.reason}</span>}
        <span className="availability-link">Voir les créneaux →</span>
      </button>
      {upcoming(a)&&!a.reason&&<details className="availability-menu"><summary aria-label="Actions de la disponibilité">⋯</summary><div>
        {a.status==='actif'&&<><button onClick={()=>setEditing(a)}>Modifier</button><button onClick={()=>setConfirm({range:a,open:false})}>Bloquer</button></>}
        {a.status==='bloqué'&&<button onClick={()=>setConfirm({range:a,open:true})}>Libérer</button>}
        <button onClick={()=>setRemoving(a)}>Supprimer</button>
        <button onClick={()=>onImpediment(a)}>Déclarer un empêchement</button>
      </div></details>}
    </article>)}</div>
    {!shown.length&&<div className="empty-state">Aucune disponibilité {tab==='upcoming'?'à venir':'passée'}.</div>}
    {selected&&<div className="availability-detail panel"><div className="availability-toolbar"><div><h2>Créneaux du {dakarLabel(selected.start)}</h2><p>Les rendez-vous sont partagés par spécialité.</p></div><button className="btn outline" onClick={()=>setDetail(null)}>Fermer</button></div>
      {slots(selected).map(s=><div className="availability-slot" key={s.at.toISOString()}>
        <b>{dakarDay(s.at)!==dakarDay(selected.start)?dakarLabel(s.at)+' · ':''}{dakarTime(s.at)} – {dakarTime(s.end)}</b>
        <span>{s.bookings.length?'Réservé':selected.status==='actif'?'Libre':'Bloqué'}</span>
        {s.bookings.map(b=><details key={b.id}><summary>Informations du patient</summary><p>{b.patient} · {b.phone||'Téléphone non renseigné'}</p></details>)}
        {upcoming(selected)&&s.at.getTime()>now&&!selected.reason&&!s.bookings.length&&<button className="btn outline" onClick={()=>setConfirm({range:selected,slot:s.at.toISOString(),open:selected.status!=='actif'})}>{selected.status==='actif'?'Bloquer':'Libérer'}</button>}
      </div>)}
    </div>}
    {(editing||confirm||choosing||removing)&&<div className="modal-backdrop"><div className="modal" role="dialog" aria-modal="true" aria-label="Disponibilités">
      {removing&&<><h2>Supprimer cette plage ?</h2><p className="modal-sub">Une plage avec des rendez-vous ne peut pas être supprimée. Dans ce cas, déclarez un empêchement.</p>
        <button className="btn danger full-width" disabled={busy} onClick={()=>{const a=removing;if(booked(a)){notify('Des rendez-vous existent : déclarez un empêchement.');return;}void run(async()=>{if(remote)await deleteAvailability(a.id);else onLocalChange(ranges.filter(x=>x.id!==a.id));setRemoving(null);setDetail(null);},'Disponibilité retirée.');}}>Confirmer la suppression</button>
        <button className="cancel-link" onClick={()=>setRemoving(null)}>Annuler</button></>}
      {editing&&<><h2>Modifier la disponibilité</h2><form onSubmit={saveEdit}>
        <label>Date<input type="date" name="day" defaultValue={dakarDay(editing.start)} required/></label>
        <label>Début<input type="time" name="start" defaultValue={dakarTime(editing.start)} required/></label>
        <label>Fin<input type="time" name="end" defaultValue={dakarTime(editing.end)} required/></label>
        <label>Durée en minutes<input name="duration" type="number" min="10" max="240" defaultValue={editing.duration} required/></label>
        <button className="btn primary full-width" disabled={busy}>Enregistrer</button>
      </form><button className="cancel-link" onClick={()=>setEditing(null)}>Annuler</button></>}
      {confirm&&<><h2>{confirm.open?'Libérer':'Bloquer'} {confirm.slot?'ce créneau':'cette plage'} ?</h2>
        <p className="modal-sub">Les rendez-vous existants restent inchangés. En cas de réservation, déclarez un empêchement.</p>
        <button className="btn primary full-width" disabled={busy} onClick={changeOpen}>Confirmer</button>
        <button className="cancel-link" onClick={()=>setConfirm(null)}>Annuler</button></>}
      {choosing&&<><h2>Déclarer un empêchement</h2><p className="modal-sub">Choisissez la plage concernée.</p>
        {ranges.filter(a=>upcoming(a)&&a.status==='actif').map(a=><button key={a.id} className="btn outline full-width" onClick={()=>{setChoosing(false);onImpediment(a);}}>{dakarLabel(a.start)} · {dakarTime(a.start)}</button>)}
        {!ranges.some(a=>upcoming(a)&&a.status==='actif')&&<p>Aucune plage ouverte à sélectionner.</p>}
        <button className="cancel-link" onClick={()=>setChoosing(false)}>Fermer</button></>}
    </div></div>}
  </>;
}
