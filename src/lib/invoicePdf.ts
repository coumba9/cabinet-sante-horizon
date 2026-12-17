import type { PatientInvoiceRecord } from './backend';

const winAnsi = (value: string) => [...value].map(char => {
  const mapped: Record<string, string> = {
    '€': String.fromCharCode(128), '‘': String.fromCharCode(145), '’': String.fromCharCode(146),
    '“': String.fromCharCode(147), '”': String.fromCharCode(148), '–': String.fromCharCode(150),
    '—': String.fromCharCode(151), 'œ': 'oe', 'Œ': 'OE', '…': '...', ' ': ' ', '\u00a0': ' ',
  };
  if (mapped[char]) return mapped[char];
  const code = char.codePointAt(0) || 63;
  return code >= 32 && code <= 126 || code >= 160 && code <= 255 ? String.fromCharCode(code) : '?';
}).join('');

const literal = (value: string) => `(${winAnsi(value).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')})`;
const text = (x: number, y: number, size: number, value: string, font = 'F1', color = '0.16 0.24 0.21') =>
  `${color} rg BT /${font} ${size} Tf ${x} ${y} Td ${literal(value)} Tj ET`;

export function downloadInvoicePdf(invoice: PatientInvoiceRecord, cabinet: string) {
  const date = (value: string) => new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Dakar', dateStyle: 'long', timeStyle: 'short',
  }).format(new Date(value));
  const money = new Intl.NumberFormat('fr-FR', {
    style: 'currency', currency: 'XOF', maximumFractionDigits: 0,
  }).format(invoice.amount);
  const rows = [
    ['Facture', invoice.invoiceNumber],
    ['Patient', invoice.patientName],
    ['Téléphone', invoice.patientPhone],
    ['Spécialité', invoice.specialty],
    ['Date du rendez-vous', date(invoice.appointmentAt)],
    ['Date du règlement', date(invoice.paidAt)],
    ['Mode de paiement', invoice.paymentMethod],
    ['Référence de transaction', invoice.paymentReference || 'Non applicable'],
  ];

  const commands = [
    text(48, 786, 21, cabinet, 'F2', '0.14 0.36 0.30'),
    text(48, 758, 12, 'FACTURE ACQUITTEE', 'F2'),
    text(48, 738, 10, 'Document genere depuis la plateforme', 'F1', '0.37 0.43 0.40'),
    '0.14 0.36 0.30 RG 1.5 w 48 722 m 547 722 l S',
  ];
  let y = 690;
  for (const [label, value] of rows) {
    commands.push(text(50, y, 10, label, 'F1', '0.37 0.43 0.40'));
    commands.push(text(248, y, 10, value, 'F2'));
    commands.push(`0.88 0.91 0.89 RG 0.6 w 48 ${y - 12} m 547 ${y - 12} l S`);
    y -= 32;
  }
  commands.push(
    '0.93 0.96 0.94 rg 48 362 499 52 re f',
    text(62, 393, 12, 'TOTAL REGLE', 'F2', '0.14 0.36 0.30'),
    text(370, 393, 14, money, 'F2', '0.14 0.36 0.30'),
    text(48, 330, 11, 'Statut : PAYE', 'F2', '0.14 0.36 0.30'),
    text(48, 304, 9, 'Conservez cette facture comme justificatif de reglement.'),
  );

  const stream = commands.join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach(offset => { pdf += `${offset.toString().padStart(10, '0')} 00000 n \n`; });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;

  const bytes = Uint8Array.from(pdf, char => char.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `facture-${invoice.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '-')}.pdf`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
