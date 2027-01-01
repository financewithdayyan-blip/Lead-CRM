import Papa from 'papaparse';
import { supabase } from '@/lib/supabase';
import { fetchAllPages } from '@/lib/paginate';
import { dbToLead } from '@/lib/mappers';
import type { Lead, LeadStage, Tag } from '@/types/domain';
import { STAGE_CONFIG } from '@/types/domain';
import { SMS_NUMBER_KEYS, type SmsNumberKey } from '@/lib/smsNumbers';
import type { SmsNumberLabels } from '@/hooks/useSmsNumberLabels';

/**
 * Lead export. The first 17 columns are EXACTLY the importer's own fields, in
 * the importer's own order and with the importer's own field set
 * (CSV_FIELD_GUESSES in lib/csv.ts; phone columns are worded "Phone Number 1/2"), so an exported file re-imports with every
 * column auto-mapped. Everything after that is extra detail that the importer
 * simply ignores.
 */

export interface ExportContext {
  tags: Tag[];
  smsLabels: SmsNumberLabels | undefined;
}

type Col = { header: string; value: (l: Lead, ctx: ExportContext) => string | number | null | undefined };

const n = (v: number | null | undefined) => (v === null || v === undefined ? '' : v);

/** DB ISO date (YYYY-MM-DD) -> MM/DD/YYYY, which the importer's auction-date parser reads back. */
function usDate(iso: string | null | undefined): string {
  const m = (iso ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : '';
}

function isoDateTime(ts: string | null | undefined): string {
  return ts ? ts.replace('T', ' ').slice(0, 19) : '';
}

/** "12174082781" -> "(217) 408-2781"; anything unexpected is returned as stored. */
function prettyPhone(raw: string | null | undefined): string {
  const d = (raw ?? '').replace(/\D/g, '');
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
  return ten.length === 10 ? `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}` : (raw ?? '');
}

function smsSlot(l: Lead): SmsNumberKey | null {
  return SMS_NUMBER_KEYS.find((k) => k === l.assignedSmsNumber) ?? null;
}

const yn = (b: boolean) => (b ? 'Yes' : 'No');

export const EXPORT_COLUMNS: Col[] = [
  // ── same fields/labels/order as the importer ────────────────────────────
  { header: 'First Name', value: (l) => l.firstName },
  { header: 'Last Name', value: (l) => l.lastName },
  { header: 'Phone Number 1', value: (l) => prettyPhone(l.phone) },
  { header: 'Phone Number 2', value: (l) => prettyPhone(l.phone2) },
  { header: 'Email', value: (l) => l.email },
  { header: 'Address', value: (l) => l.address },
  { header: 'City', value: (l) => l.city },
  { header: 'State', value: (l) => l.state },
  { header: 'Zip', value: (l) => l.zip },
  { header: 'Beds', value: (l) => n(l.beds) },
  { header: 'Baths', value: (l) => n(l.baths) },
  { header: 'Sqft', value: (l) => n(l.sqft) },
  { header: 'Lot Size', value: (l) => l.lotSize },
  { header: 'Property Type', value: (l) => l.propType },
  { header: 'Auction Date', value: (l) => usDate(l.auctionDate) },
  { header: 'Source', value: (l) => l.source },
  { header: 'Notes', value: (l) => l.notes },
  // ── SMS sending identity ────────────────────────────────────────────────
  {
    header: 'SMS Sending Number',
    value: (l, c) => {
      const k = smsSlot(l);
      return k ? prettyPhone(c.smsLabels?.[k]?.phoneNumber) : '';
    },
  },
  {
    header: 'SMS Number Label',
    value: (l, c) => {
      const k = smsSlot(l);
      return k ? (c.smsLabels?.[k]?.label ?? '') : '';
    },
  },
  { header: 'SMS Number Slot', value: (l) => smsSlot(l) ?? '' },
  // ── everything else on the lead ─────────────────────────────────────────
  { header: 'Lead #', value: (l) => n(l.leadNum) },
  { header: 'Stage', value: (l) => STAGE_CONFIG[l.stage as LeadStage]?.label ?? l.stage },
  { header: 'Tags', value: (l, c) => l.tagIds.map((id) => c.tags.find((t) => t.id === id)?.name).filter(Boolean).join('; ') },
  { header: 'Rating', value: (l) => n(l.rating) },
  { header: 'AI Score', value: (l) => n(l.aiScore) },
  { header: 'Year Built', value: (l) => n(l.yearBuilt) },
  { header: 'Condition', value: (l) => l.condition },
  { header: 'Occupancy', value: (l) => l.occupancy },
  { header: 'Motivation', value: (l) => l.motivation },
  { header: 'ARV', value: (l) => n(l.arv) },
  { header: 'As-Is Value', value: (l) => n(l.asIs) },
  { header: 'Est. Repairs', value: (l) => n(l.estRepairs) },
  { header: 'Min Offer', value: (l) => n(l.minOffer) },
  { header: 'Max Offer', value: (l) => n(l.maxOffer) },
  { header: 'Asking Price', value: (l) => n(l.askingPrice) },
  { header: 'Final Price', value: (l) => n(l.finalPrice) },
  { header: 'Assignment Fee', value: (l) => n(l.assignmentFee) },
  { header: 'Mortgage Balance', value: (l) => n(l.mortgageBalance) },
  { header: 'Monthly Payment', value: (l) => n(l.monthlyPayment) },
  { header: 'Back Taxes', value: (l) => n(l.backTaxes) },
  { header: 'Solution', value: (l) => l.solution },
  { header: 'Offer Terms', value: (l) => l.offerTerms },
  { header: 'Next Step', value: (l) => l.nextStep },
  { header: 'Next Follow-Up', value: (l) => usDate(l.nextFollowUp) },
  { header: 'Preferred Contact', value: (l) => l.preferredContactMethod },
  { header: 'Best Time To Contact', value: (l) => l.bestTimeToContact },
  { header: 'Opted Out', value: (l) => yn(l.optedOut) },
  { header: 'Last Message', value: (l) => isoDateTime(l.lastMessageAt) },
  { header: 'Created', value: (l) => isoDateTime(l.createdAt) },
  { header: 'Lead ID', value: (l) => l.id },
];

/** Stops a text cell from being run as a formula when the file is opened in
 *  Excel/Sheets. Any leading = + - @ is neutralised — including phone-like
 *  values: a stored "+1904-555-1850" would otherwise be evaluated by Excel as
 *  arithmetic and show up as a negative number. Phones are written as
 *  "(904) 555-1850" by prettyPhone, which never starts with those characters. */
function safeCell(v: string | number | null | undefined): string | number {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return v;
  if (/^[=@+\-\t\r]/.test(v)) return `'${v}`;
  return v;
}

export function leadsToRows(leads: Lead[], ctx: ExportContext): Array<Array<string | number>> {
  return leads.map((l) => EXPORT_COLUMNS.map((c) => safeCell(c.value(l, ctx))));
}

export interface ExportScope {
  /** The lead list's owner (its own account, or a team member being viewed). */
  userId: string;
  /** If set, exports exactly these leads; otherwise everything matching the filters below. */
  ids?: string[];
  search?: string;
  stage?: LeadStage | '';
  tagId?: string;
}

const SELECT = '*, lead_tags(tag_id)';

/** Every lead in scope, paged in 1000-row windows (PostgREST's silent cap). */
export async function fetchLeadsForExport(scope: ExportScope): Promise<Lead[]> {
  if (scope.ids) {
    const out: Lead[] = [];
    for (let i = 0; i < scope.ids.length; i += 100) {
      const { data, error } = await supabase
        .from('leads')
        .select(SELECT)
        .in('id', scope.ids.slice(i, i + 100));
      if (error) throw new Error(error.message);
      out.push(...(data ?? []).map(dbToLead));
    }
    return out.sort((a, b) => (a.leadNum ?? 0) - (b.leadNum ?? 0));
  }

  const rows = await fetchAllPages<any>((from, to) => {
    let q = supabase
      .from('leads')
      .select(scope.tagId ? '*, lead_tags!inner(tag_id)' : SELECT)
      .eq('user_id', scope.userId);
    if (scope.stage) q = q.eq('stage', scope.stage);
    if (scope.tagId) q = q.eq('lead_tags.tag_id', scope.tagId);
    const s = (scope.search ?? '').trim();
    if (s) {
      const p = `%${s}%`;
      q = q.or(`first_name.ilike.${p},last_name.ilike.${p},phone.ilike.${p},address.ilike.${p}`);
    }
    // Stable order so successive range() windows never skip or repeat a row.
    return q.order('lead_num', { ascending: true }).order('id', { ascending: true }).range(from, to);
  });
  return rows.map(dbToLead);
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportLeads(
  scope: ExportScope,
  ctx: ExportContext,
  format: 'csv' | 'xlsx',
): Promise<number> {
  const leads = await fetchLeadsForExport(scope);
  const headers = EXPORT_COLUMNS.map((c) => c.header);
  const rows = leadsToRows(leads, ctx);
  const stamp = new Date().toISOString().slice(0, 10);

  if (format === 'xlsx') {
    // Lazy: SheetJS is heavy and only needed once someone actually exports to Excel.
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Leads');
    const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    download(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `leads-${stamp}.xlsx`);
  } else {
    // BOM so Excel reads UTF-8 names/addresses correctly.
    const csv = '\uFEFF' + Papa.unparse({ fields: headers, data: rows });
    download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `leads-${stamp}.csv`);
  }
  return leads.length;
}
