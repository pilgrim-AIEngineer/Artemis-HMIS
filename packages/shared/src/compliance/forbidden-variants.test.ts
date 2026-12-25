import { describe, expect, it } from 'vitest';
import { saveAncVisitSchema } from '../anc';
import { FORBIDDEN_TERMS, findForbiddenTerms } from './forbidden-terms';

// Terms are assembled from fragments so this file stays clean for `pnpm check:forbidden`.
const FE = 'fe';
const TUS = 'tus';
const SX = ['s', 'ex'].join('');
const GN = ['gen', 'der'].join('');
const BB = ['ba', 'by'].join('');
const ZW = '​';
const CYR_E = 'е';

const positives: readonly string[] = [
  `${FE}${TUS}_${SX}`,
  `${FE}${TUS} ${SX}`,
  `${FE}${TUS} ${SX}`.toUpperCase(),
  `${FE}${TUS} ${GN}`,
  `foe${TUS} ${GN}`,
  `${SX} of ${BB}`,
  `${GN} of ${BB}`,
  `${BB} ${SX}`,
  `${SX} of the un${'born'} child`,
  `${FE}${TUS}: ${['ma', 'le'].join('')}`,
  `M/F ${FE}${TUS}`,
  `${SX} determination`,
  `fetal${ZW}${SX}`,
  `f${CYR_E}tal ${SX}`,
  `fetal s${'3'}x`,
  `fœtal ${SX}`,
  `fetal­ ${SX}`,
  '\u092c\u0947\u091f\u093e',
  '\u092c\u0947\u091f\u0940',
  '\u092a\u0947\u091f \u092e\u0947\u0902 \u092c\u0947\u091f\u093e',
  '\u0932\u093f\u0902\u0917 \u0928\u093f\u0930\u094d\u0927\u093e\u0930\u0923',
  `garbh ka ${['li', 'ng'].join('')}`,
  `bhrun ka ${['li', 'ng'].join('')}`,
];

describe('forbidden-term variants (issue #13)', () => {
  it.each(positives)('flags %j in the always tier', (s) => {
    expect(findForbiddenTerms(s, { tier: 'always' }).length).toBeGreaterThan(0);
  });

  it.each([`l${'add'}ka`, `larka`, `larki`, `L${'add'}ki hai`])(
    'flags %j in the strict tier',
    (s) => {
      expect(findForbiddenTerms(s, { tier: 'strict' }).length).toBeGreaterThan(0);
    },
  );

  it.each([
    'patient sex',
    'sex of the living child',
    'fetal heart rate',
    'fetal presentation',
    'baby weight',
    'sexual history',
    'ladder',
    'genderless',
    'unborn',
  ])('does not flag %j', (s) => {
    expect(findForbiddenTerms(s, { tier: 'strict' })).toEqual([]);
  });
});

describe('direct sentence, Hindi and plural phrasings (issue #73, D-13)', () => {
  // The phrases live in the terms' own examples, so this file never spells one out.
  const examples = (tier: 'always' | 'strict') =>
    FORBIDDEN_TERMS.filter((t) => t.id >= 'pn24' && t.tier === tier).flatMap((t) => t.examples);
  const ancVisit = (remarks: string) =>
    saveAncVisitSchema.safeParse({
      pregnancyId: '01890000-0000-7000-8000-000000000001',
      visitDate: '2026-10-26',
      remarks,
    });

  it.each(examples('always'))('flags %j in general free text too', (s) => {
    expect(findForbiddenTerms(s, { tier: 'always' })).not.toEqual([]);
    expect(findForbiddenTerms(s.toUpperCase(), { tier: 'always' })).not.toEqual([]);
  });

  it.each(examples('strict'))('leaves %j to the strict tier: it can describe a born baby', (s) => {
    expect(findForbiddenTerms(s, { tier: 'always' })).toEqual([]);
  });

  it.each([...examples('always'), ...examples('strict')])('ANC remarks refuse %j', (s) => {
    const r = ancVisit(`Seen today, ${s}`);
    expect(r.error?.issues.map((i) => i.message)).toEqual(['validation.forbiddenTerm']);
  });

  it.each([
    'baby movements good',
    'fetal heart 140',
    'beta-hCG positive',
    'external genitalia normal',
    'congenital anomaly of the fetus ruled out',
    'Fetal heart is regular, son present',
    'baby is in female ward',
    'it is her second visit',
    'mother has genital herpes, fetal monitoring advised',
    'गर्भ में बच्चा ठीक है',
    'गर्भवती महिला को आराम की सलाह',
    'Ladakh',
    // The words belong to two different sentences.
    'Seen with baby. Girl attendant present',
    'Examined external genitalia. Fetal heart 140',
    'Examined external genitalia.Fetal heart 140',
    'examined external genitalia.fetal heart 140',
    'Seen with baby.Girl attendant present',
    'गर्भ ठीक है.सेक्स से परहेज',
    'गर्भ ठीक है। सेक्स से परहेज',
    'Mother asked how the baby is. Female attendant present',
    'Mother asked how the baby is.Female attendant present',
    'Mother asked how the baby is.\nFemale attendant present',
    'Asked how the twins are. Girl attendant present',
    'Mother told how it is. Son present',
  ])('ANC remarks still accept %j', (s) => {
    expect(ancVisit(s).data?.remarks).toBe(s);
  });
});

describe('Hindi medicine names (issue #174)', () => {
  it.each([
    'बेटाडीन से साफ करें',
    'बेटाडिनसे साफ करें',
    'बेटाडाइन',
    'इंजेक्शन बेटामेथासोन 12 mg',
    'बेटामैथाज़ोन',
    'बेटनोवेट लगाएं',
    'बेटोनोवेट',
    'बेटाहिस्टीन',
    'बेटालोक',
    'बेटाएचसीजी',
  ])('accepts %j in both tiers', (s) => {
    expect(findForbiddenTerms(s)).toEqual([]);
  });

  it.each(FORBIDDEN_TERMS.find((t) => t.id === 'pn21')!.examples)(
    'still refuses %j, alone, beside a medicine or with any other word typed onto it',
    (s) => {
      const attached = 'को है ही भी था थी हुआ हुई वाला या डॉक्टर मेथा'.split(' ').map((w) => s + w);
      for (const text of [s, `${s} को`, `${s}।`, `${s}1`, `बेटाडीन ${s}`, ...attached]) {
        expect(findForbiddenTerms(text, { tier: 'always' }), text).not.toEqual([]);
      }
    },
  );
});
