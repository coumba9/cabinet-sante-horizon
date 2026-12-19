import type { AvailabilityRecord, AppointmentRecord } from './backend';

const minute = 60_000;
export const slotCount = (a: AvailabilityRecord) => {
  const length = new Date(a.end).getTime() - new Date(a.start).getTime();
  return Number.isFinite(length) && a.duration > 0 ? Math.max(0, Math.floor(length / (a.duration * minute))) : 0;
};
export const dakarDate = (value: string | Date) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Dakar', year: 'numeric', month: '2-digit', day: '2-digit',
}).formatToParts(new Date(value)).reduce((p, part) => {
  if (part.type === 'year' || part.type === 'month' || part.type === 'day') p[part.type] = part.value;
  return p;
}, { year: '', month: '', day: '' });
export const dakarDay = (value: string | Date) => {
  const p = dakarDate(value);
  return `${p.year}-${p.month}-${p.day}`;
};
export const dakarTime = (value: string | Date) => new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Africa/Dakar', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(new Date(value));
export const dakarLabel = (value: string | Date) => new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Africa/Dakar', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
}).format(new Date(value));
export const dakarInput = (day: string, time: string) => `${day}T${time}:00Z`;
export function availabilitySlots<T extends Pick<AppointmentRecord, 'specialty'|'date'|'time'|'status'>>(a: AvailabilityRecord, appointments: T[], specialty?: number) {
  const start = new Date(a.start).getTime();
  return Array.from({ length: Math.min(slotCount(a), 10000) }, (_, i) => {
    const at = new Date(start + i * a.duration * minute);
    const end = new Date(at.getTime() + a.duration * minute);
    const bookings = specialty == null ? [] : appointments.filter(p =>
      p.specialty === specialty && ['confirmé', 'reprogrammé'].includes(p.status) &&
      p.date === dakarDay(at) && p.time === dakarTime(at));
    return { at, end, bookings };
  });
}
