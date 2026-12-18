import { formatDateTime, MAX_QUICK_ORDERS_ON_SHEET } from '@hmis/shared';
import { code128Svg } from '../barcode';
import { L } from '../labels';
import type { RiskCode } from '@hmis/shared';
import type { Bilingual, PrintMeta } from '../types';
import { RISK_LABELS } from './anc-card';

import type { VitalKey } from './format';

export type { VitalKey };

/** Everything the OPD sheet shows (docs/10 §7). The QR (in `PrintMeta`) encodes the visit id only. */
export interface OpdSheetData {
  doctor: {
    name: string;
    nameHi: string | null;
    qualifications: string | null;
    registration: string | null;
  };
  patient: {
    name: string;
    nameHi: string | null;
    /** `28y / F` */
    ageSex: string;
    uhid: string;
    guardian: string | null;
    locality: string | null;
    mobileLast4: string | null;
  };
  visit: {
    number: string;
    tokenNo: number | null;
    startedAt: Date;
    payer: string;
  };
  /** Printed when the vitals desk has entered them (OPD-01); null leaves the boxes blank. */
  vitals: Partial<Record<VitalKey, string>> | null;
  /** Out-of-range readings: `*` amber, `**` red, with a key line under the boxes. */
  vitalFlags?: Partial<Record<VitalKey, 'amber' | 'red'>>;
  /** Readings beyond the five boxes (height, sugar, pregnancy or child measures), label + value. */
  vitalsMore?: { label: Bilingual; value: string }[];
  /** Patient alerts for the doctor (docs/11 §1: Raised BP in pregnancy). */
  alerts?: 'raised_bp_pregnancy'[];
  /** Active pregnancy block (docs/10 §8, OPD-05); absent for other patients. */
  pregnancy?: {
    gaLabel: string;
    edd: string;
    gpal: string;
    risks: RiskCode[];
    /** Newest first: date, BP, weight. */
    lastVisits: { date: string; bp: string | null; weightKg: number | null }[];
    testsDue: Bilingual[];
    testsOverdue: Bilingual[];
    td: 'done' | 'due' | 'overdue' | 'upcoming' | 'skipped';
  };
  /** The previous visit, its diagnosis and up to five drugs of its Rx (docs/10 §7 item 5). */
  lastVisit: { date: string; doctor: string; diagnosis?: string | null; drugs?: string[] } | null;
  quickOrders: string[];
  /** Rx sets of this doctor marked for the sheet (OPD-08): tick a code, the assistant applies it. */
  rxSets?: { code: string; name: string }[];
}

/** Numbered lines in the ℞ column. */
const RX_LINES = 7;
const FOLLOW_UP_TICKS: Bilingual[] = [
  { hi: '7 दिन', en: '7 d' },
  { hi: '15 दिन', en: '15 d' },
  { hi: '1 माह', en: '1 m' },
  { hi: '3 माह', en: '3 m' },
];

const VITALS: { key: VitalKey; label: Bilingual; unit: string }[] = [
  { key: 'bp', label: L.bp, unit: 'mmHg' },
  { key: 'pulse', label: L.pulse, unit: '/min' },
  { key: 'weight', label: L.weight, unit: 'kg' },
  { key: 'temp', label: L.temp, unit: '°F' },
  { key: 'spo2', label: L.spo2, unit: '%' },
];

const bi = (l: Bilingual) => `${l.hi} / ${l.en}`;

/**
 * Pre-filled A5 OPD sheet (REG-06): the doctor writes on it, the assistant scans the QR and
 * transcribes. Sections follow docs/10 §7 top to bottom; the pregnancy, child and previous-drug
 * context blocks arrive with the ANC and paediatric modules.
 */
export function OpdSheet({ data, meta }: { data: OpdSheetData; meta: PrintMeta }) {
  const { doctor, patient, visit, vitals, lastVisit } = data;
  const flags = data.vitalFlags ?? {};
  const more = data.vitalsMore ?? [];
  const flagged = Object.keys(flags).length > 0 || more.some((m) => m.value.endsWith('*'));
  const orders = data.quickOrders.slice(0, MAX_QUICK_ORDERS_ON_SHEET);
  return (
    <div className="sheet">
      <p className="sheet-doctor">
        <strong>{doctor.nameHi ?? doctor.name}</strong>
        {doctor.nameHi && <span> / {doctor.name}</span>}
        {doctor.qualifications && <span> · {doctor.qualifications}</span>}
        {doctor.registration && (
          <span>
            {' '}
            · {bi(L.regNo)} {doctor.registration}
          </span>
        )}
      </p>

      <div className="sheet-top">
        <div className="sheet-strip">
          <p className="sheet-name">
            <span className="sheet-k">{bi(L.name)}</span>
            <strong>{patient.name}</strong>
            {patient.nameHi && <span> / {patient.nameHi}</span>}
          </p>
          <div className="sheet-grid">
            <Field label={L.ageSex} value={patient.ageSex} />
            <Field label={L.uhid} value={patient.uhid} strong />
            <Field
              label={L.token}
              value={visit.tokenNo === null ? '—' : String(visit.tokenNo)}
              strong
            />
            <Field label={L.dateTime} value={formatDateTime(visit.startedAt)} />
            <Field label={L.guardian} value={patient.guardian ?? '—'} />
            <Field label={L.locality} value={patient.locality ?? '—'} />
            <Field
              label={L.mobile}
              value={patient.mobileLast4 ? `XXXXXX${patient.mobileLast4}` : '—'}
            />
            <Field label={L.payer} value={visit.payer} />
          </div>
        </div>
        <div className="sheet-codes">
          <div
            className="sheet-qr"
            role="img"
            aria-label="QR"
            dangerouslySetInnerHTML={{ __html: meta.qrSvg }}
          />
          <div
            className="sheet-barcode"
            dangerouslySetInnerHTML={{ __html: code128Svg(visit.number) }}
          />
          <p className="sheet-visit-no">{visit.number}</p>
        </div>
      </div>

      <div className="sheet-vitals" data-testid="sheet-vitals">
        <span className="sheet-k">{bi(L.vitals)}</span>
        {VITALS.map((v) => (
          <span key={v.key} className="sheet-vital">
            <span className="sheet-vital-label">{v.label.en}</span>
            <span className="sheet-vital-box" data-flag={flags[v.key]}>
              {vitals?.[v.key] ?? ''}
              {flags[v.key] === 'red' ? '**' : flags[v.key] ? '*' : ''}
            </span>
            <span className="sheet-vital-unit">{v.unit}</span>
          </span>
        ))}
        {more.map((m) => (
          <span key={m.label.en} className="sheet-vital sheet-vital-more">
            <span className="sheet-vital-label">{m.label.en}</span>
            <span className="sheet-vital-box">{m.value}</span>
          </span>
        ))}
        {flagged && <span className="sheet-vital-key">* {bi(L.outOfRange)}</span>}
      </div>

      {(data.alerts ?? []).length > 0 && (
        <p className="sheet-alert" data-testid="sheet-alert">
          <strong>{bi(L.alert)}:</strong> {bi(L.raisedBpPregnancy)}
        </p>
      )}

      {data.pregnancy && <PregnancyBlock p={data.pregnancy} />}

      <div className="sheet-context">
        <p>
          <strong>{bi(L.allergies)}:</strong> <span className="sheet-blank-line" />
        </p>
        <p>
          <strong>{bi(L.lastVisit)}:</strong>{' '}
          {lastVisit
            ? [
                lastVisit.date,
                lastVisit.doctor,
                lastVisit.diagnosis && `${L.dx.en}: ${lastVisit.diagnosis}`,
              ]
                .filter(Boolean)
                .join(' · ')
            : bi(L.firstVisit)}
        </p>
        {lastVisit?.drugs && lastVisit.drugs.length > 0 && (
          <p className="sheet-last-rx" data-testid="sheet-last-rx">
            <strong>{L.lastRx.en}:</strong> {lastVisit.drugs.join(', ')}
          </p>
        )}
      </div>

      <div className="sheet-write" data-testid="sheet-write">
        <div className="sheet-write-left">
          <div className="sheet-zone sheet-zone-grow">
            <span className="sheet-k">{bi(L.chiefComplaints)}</span>
          </div>
          <div className="sheet-zone sheet-zone-grow">
            <span className="sheet-k">{bi(L.examination)}</span>
          </div>
          <div className="sheet-zone sheet-zone-dx">
            <span className="sheet-k">{bi(L.diagnosis)}</span>
          </div>
        </div>
        <div className="sheet-write-right">
          <span className="sheet-k sheet-rx-mark">℞</span>
          <ol className="sheet-rx-lines">
            {Array.from({ length: RX_LINES }, (_, i) => (
              <li key={i} />
            ))}
          </ol>
        </div>
      </div>

      {(data.rxSets ?? []).length > 0 && (
        <div className="sheet-sets" data-testid="sheet-rx-sets">
          <span className="sheet-k">{bi(L.rxSets)}</span>
          <ul>
            {data.rxSets!.map((r) => (
              <li key={r.code}>
                <span className="sheet-tick" /> <strong>{r.code}</strong> {r.name}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="sheet-orders">
        <span className="sheet-k">{bi(L.tests)}</span>
        <ul>
          {orders.map((o) => (
            <li key={o}>
              <span className="sheet-tick" /> {o}
            </li>
          ))}
          <li className="sheet-other">
            <span className="sheet-tick" /> {L.otherTests.en}: <span className="sheet-blank-line" />
          </li>
        </ul>
      </div>

      <div className="sheet-follow">
        <span className="sheet-follow-ticks" data-testid="sheet-follow">
          <strong>{bi(L.followUp)}:</strong>
          {FOLLOW_UP_TICKS.map((f) => (
            <span key={f.en}>
              <span className="sheet-tick" /> {f.en}
            </span>
          ))}
          <span>
            <span className="sheet-tick" /> <span className="sheet-blank-line short" />{' '}
            {L.afterDays.en} / {L.orDate.en}
          </span>
        </span>
        <span>
          {bi(L.admit)}: <span className="sheet-tick" /> {L.yes.en} <span className="sheet-tick" />{' '}
          {L.no.en}
        </span>
      </div>

      <div className="sheet-sign">
        <span>{bi(L.signature)}</span>
      </div>
    </div>
  );
}

function Field({ label, value, strong }: { label: Bilingual; value: string; strong?: boolean }) {
  return (
    <p className="sheet-field">
      <span className="sheet-k">{label.en}</span>
      {strong ? <strong>{value}</strong> : value}
    </p>
  );
}

const TD_WORDS = {
  done: { hi: 'हो गया', en: 'done' },
  due: { hi: 'अभी देय', en: 'due' },
  overdue: { hi: 'देर', en: 'overdue' },
  upcoming: { hi: 'आगे', en: 'later' },
  skipped: { hi: 'छोड़ा', en: 'skipped' },
} as const satisfies Record<string, Bilingual>;

/** ANC context for the doctor (docs/10 §8): GA, EDD, G P A L, risks in bold, last visits, tests due, Td. */
function PregnancyBlock({ p }: { p: NonNullable<OpdSheetData['pregnancy']> }) {
  const names = (l: Bilingual[]) => l.map((x) => x.en).join(', ');
  return (
    <div className="sheet-preg" data-testid="sheet-pregnancy">
      <p>
        <strong>{bi({ hi: 'गर्भवती', en: 'Pregnant' })}:</strong> {p.gaLabel} · EDD {p.edd} ·{' '}
        {p.gpal}
      </p>
      {p.risks.length > 0 && (
        <p className="sheet-preg-risks" data-testid="sheet-risks">
          <strong>{bi({ hi: 'जोखिम', en: 'Risk' })}:</strong>{' '}
          {p.risks.map((r) => RISK_LABELS[r].en).join(', ')}
        </p>
      )}
      {p.lastVisits.length > 0 && (
        <p>
          {p.lastVisits
            .map((v) => `${v.date} ${v.bp ?? '—'}${v.weightKg === null ? '' : ` ${v.weightKg}kg`}`)
            .join(' · ')}
        </p>
      )}
      {(p.testsOverdue.length > 0 || p.testsDue.length > 0) && (
        <p>
          {p.testsOverdue.length > 0 && (
            <span>
              <strong>{bi(TD_WORDS.overdue)}:</strong> {names(p.testsOverdue)}.{' '}
            </span>
          )}
          {p.testsDue.length > 0 && (
            <span>
              <strong>{bi(TD_WORDS.due)}:</strong> {names(p.testsDue)}.
            </span>
          )}
        </p>
      )}
      <p>
        Td: {TD_WORDS[p.td].en} / {TD_WORDS[p.td].hi}
      </p>
    </div>
  );
}
