import { describe, expect, it } from 'vitest';
import { FORBIDDEN_TERMS, findForbiddenTerms } from './forbidden-terms';
import { saveAncVisitSchema } from '../anc';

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

describe('sentence, Hindi and plural phrasings (issue #73, D-13)', () => {
  // The phrases live in the terms' own examples, so this file never spells one out.
  const examples = (tier: 'always' | 'strict') =>
    FORBIDDEN_TERMS.filter((t) => t.id >= 'pn24' && t.tier === tier).flatMap((t) => t.examples);
  const example = (id: string) => FORBIDDEN_TERMS.find((t) => t.id === id)!.examples[0]!;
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
    'Beta HCG positive, fetal heart is regular',
    'fetus is beta thalassemia carrier',
    'Baby is breech. Review in 2 weeks.',
    'reason for the visit: baby is less active this season',
    'external genitalia normal',
    'mother has genital herpes, fetal monitoring advised',
    'congenital anomaly of the fetus ruled out',
    'twin pregnancy, both fetal hearts seen',
    'it is advised to rest',
    'Ladakh',
    'बेटोनोवेट लगाएं',
    "baby's weight is good",
    'it is her second visit',
    'गर्भ में बच्चा ठीक है',
    'गर्भवती महिला को आराम की सलाह',
    'लड़ाई',
  ])('ANC remarks still accept %j', (s) => {
    expect(ancVisit(s).data?.remarks).toBe(s);
  });

  it.each([
    // The words belong to two different sentences.
    'Baby is well. Girl attendant present',
    'गर्भ ठीक है। कन्या विद्यालय',
    'Examined external genitalia. Fetal heart 140',
    // Somebody else, not the baby.
    'baby is in female ward',
    'fetus is well, male partner tested',
    'baby movements good, patient is female',
    'Fetal heart is regular, son present',
    'Baby is fine, has one son',
    'baby is fine and has one son',
    'baby is active, daughter accompanied',
    'baby is well, advised female sterilisation',
    'baby is a bit restless, son present',
    'baby is here with her daughter',
    'baby is with son',
    'baby is with her elder son',
    'baby is being seen by female pediatrician',
    'baby is fine and her son is here',
    'baby is fine and son also present',
    'baby is well advised female sterilisation',
    'baby is fine and she has one male child',
    'fetal movement is felt by her daughter',
    "baby's female attendant present",
    'Baby is well... Girl attendant present',
    'गर्भ ठीक है, बच्ची साथ है',
    'गर्भ ठीक है बच्ची को कल से बुखार है',
    'गर्भ में महिला को तकलीफ है',
    '2 माह का गर्भ व एक बच्ची है',
  ])('does not join %j into one phrase', (s) => {
    expect(findForbiddenTerms(s)).toEqual([]);
    expect(findForbiddenTerms(s.replace('. ', '\n'))).toEqual([]);
  });

  it.each([
    'बच्ची को बुखार है',
    'बच्ची का वजन कम है',
    'बच्ची के पेट में दर्द है',
    'पेट में दर्द है बच्ची को',
    'पहले गर्भ से एक बच्ची है',
    'पिछले गर्भ की बच्ची स्वस्थ है',
    'bachchi theek hai',
    'baby ki dawai bachi hai',
  ])('leaves %j alone in both tiers: the girl is already born', (s) => {
    expect(findForbiddenTerms(s)).toEqual([]);
  });

  it('keeps notes about a born baby usable in general free text', () => {
    const born = example('pn33');
    for (const s of [`${born} is healthy`, `${born} of Sunita`, `${born} ko bukhar hai`]) {
      expect(findForbiddenTerms(s, { tier: 'always' }), s).toEqual([]);
      expect(findForbiddenTerms(s, { tier: 'strict' }), s).not.toEqual([]);
    }
  });
});
