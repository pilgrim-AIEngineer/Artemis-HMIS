import { formatDateTime } from '@hmis/shared';
import { L } from '../labels';
import type { Bilingual } from '../types';
import type { VitalKey } from './format';

/**
 * Typed prescription for the patient (OPD-09, docs/11 §2.7): what the assistant transcribed from
 * the doctor's handwritten sheet, printed bilingual on A5 so the patient can read how to take each
 * medicine in Hindi. It says it is a typed copy and who typed it; the paper stays the record.
 */
export interface RxPrintData {
  doctor: {
    name: string;
    nameHi: string | null;
    qualifications: string | null;
    registration: string | null;
  };
  patient: {
    name: string;
    nameHi: string | null;
    ageSex: string;
    uhid: string;
    mobileLast4: string | null;
  };
  visit: { number: string; tokenNo: number | null; startedAt: Date };
  vitals: Partial<Record<VitalKey, string>> | null;
  /** Active pregnancy: GA, EDD, G P A L only. */
  pregnancy: { gaLabel: string; edd: string; gpal: string } | null;
  complaints: string[];
  history: string | null;
  diagnosis: string | null;
  items: RxPrintItem[];
  tests: Bilingual[];
  admission: { expectedDate: string | null; note: string | null } | null;
  advice: string[];
  followUp: { date: string; weekday: Bilingual } | null;
  typedBy: string;
  typedAt: Date;
  version: number;
  verifiedBy: string | null;
  superseded: boolean;
}

export interface RxPrintItem {
  drugName: string;
  genericName: string | null;
  /** `1-0-1`, `BD`, `5 ml` … in English. */
  how: string;
  duration: string | null;
  quantity: string | null;
  instructionsHi: string | null;
  instructionsEn: string | null;
}

const VITALS: { key: VitalKey; label: string; unit: string }[] = [
  { key: 'bp', label: 'BP', unit: 'mmHg' },
  { key: 'pulse', label: 'Pulse', unit: '/min' },
  { key: 'weight', label: 'Wt', unit: 'kg' },
  { key: 'temp', label: 'Temp', unit: '°F' },
  { key: 'spo2', label: 'SpO₂', unit: '%' },
];

const bi = (l: Bilingual) => `${l.hi} / ${l.en}`;

export function RxPrint({ data }: { data: RxPrintData }) {
  const { doctor, patient, visit } = data;
  const vitals = VITALS.filter((v) => data.vitals?.[v.key]);
  const notes = data.complaints.length > 0 || !!data.history || !!data.diagnosis;
  return (
    <div className="rxp">
      <div className="rxp-doctor">
        <p>
          <strong>{doctor.name}</strong>
          {doctor.nameHi && <span> / {doctor.nameHi}</span>}
        </p>
        <p className="rxp-small">
          {[doctor.qualifications, doctor.registration && `${L.regNo.en} ${doctor.registration}`]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>

      <div className="rxp-patient" data-testid="rxp-patient">
        <p className="rxp-name">
          <strong>{patient.name}</strong>
          {patient.nameHi && <span> / {patient.nameHi}</span>}
          <span className="rxp-agesex">{patient.ageSex}</span>
        </p>
        <p className="rxp-grid">
          <span>
            <span className="rxp-k">UHID</span> <strong>{patient.uhid}</strong>
          </span>
          <span>
            <span className="rxp-k">{L.visitNo.en}</span> {visit.number}
          </span>
          {visit.tokenNo !== null && (
            <span>
              <span className="rxp-k">{L.token.en}</span> {visit.tokenNo}
            </span>
          )}
          <span>
            <span className="rxp-k">{L.date.en}</span> {formatDateTime(visit.startedAt)}
          </span>
        </p>
        {(vitals.length > 0 || data.pregnancy) && (
          <p className="rxp-grid rxp-vitals" data-testid="rxp-vitals">
            {vitals.map((v) => (
              <span key={v.key}>
                <span className="rxp-k">{v.label}</span> {data.vitals![v.key]} {v.unit}
              </span>
            ))}
            {data.pregnancy && (
              <span>
                <span className="rxp-k">{L.pregnancy.en}</span> {data.pregnancy.gaLabel} · EDD{' '}
                {data.pregnancy.edd} · {data.pregnancy.gpal}
              </span>
            )}
          </p>
        )}
      </div>

      {notes && (
        <dl className="rxp-notes" data-testid="rxp-notes">
          {data.complaints.length > 0 && (
            <>
              <dt>{bi(L.chiefComplaints)}</dt>
              <dd>{data.complaints.join(', ')}</dd>
            </>
          )}
          {data.history && (
            <>
              <dt>{bi(L.history)}</dt>
              <dd className="rxp-pre">{data.history}</dd>
            </>
          )}
          {data.diagnosis && (
            <>
              <dt>{bi(L.diagnosis)}</dt>
              <dd>
                <strong>{data.diagnosis}</strong>
              </dd>
            </>
          )}
        </dl>
      )}

      {data.items.length > 0 && (
        <table className="rxp-table" data-testid="rxp-items">
          <thead>
            <tr>
              <th className="rxp-rx">℞</th>
              <th>{bi(L.medicine)}</th>
              <th>{bi(L.howToTake)}</th>
              <th>{bi(L.duration)}</th>
              <th className="rxp-num">{bi(L.qty)}</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((i, n) => (
              <tr key={n}>
                <td className="rxp-num">{n + 1}.</td>
                <td>
                  <strong>{i.drugName}</strong>
                  {i.genericName && <span className="rxp-generic"> ({i.genericName})</span>}
                  {i.instructionsHi && (
                    <span className="rxp-hi" lang="hi">
                      {i.instructionsHi}
                    </span>
                  )}
                </td>
                <td className="rxp-how">{i.how || '—'}</td>
                <td>{i.duration ?? '—'}</td>
                <td className="rxp-num">{i.quantity ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {(data.tests.length > 0 || data.admission) && (
        <div className="rxp-box" data-testid="rxp-tests">
          {data.tests.length > 0 && (
            <p>
              <strong>{bi(L.investigations)}:</strong> {data.tests.map((x) => x.en).join(', ')}
            </p>
          )}
          {data.admission && (
            <p>
              <strong>{bi(L.admissionAdvised)}</strong>
              {data.admission.expectedDate && <span> · {data.admission.expectedDate}</span>}
              {data.admission.note && <span> · {data.admission.note}</span>}
            </p>
          )}
        </div>
      )}

      {data.advice.length > 0 && (
        <div className="rxp-box" data-testid="rxp-advice">
          <strong>{bi(L.advice)}:</strong>
          <ul>
            {data.advice.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </div>
      )}

      {data.followUp && (
        <p className="rxp-follow" data-testid="rxp-follow">
          <strong>{bi(L.followUp)}:</strong> {data.followUp.date} ({data.followUp.weekday.hi} /{' '}
          {data.followUp.weekday.en})
        </p>
      )}

      <div className="rxp-foot">
        <p className="rxp-small">
          {L.transcribedNote.hi}
          <br />
          {L.transcribedNote.en}
          <br />
          {L.transcribedBy.en}: {data.typedBy} · {formatDateTime(data.typedAt)}
          {data.version > 1 && <span> · v{data.version}</span>}
          {data.verifiedBy && (
            <span>
              {' '}
              · {L.verifiedBy.en}: {data.verifiedBy}
            </span>
          )}
        </p>
        <p className="rxp-sign">
          <span>{doctor.name}</span>
        </p>
      </div>
    </div>
  );
}
