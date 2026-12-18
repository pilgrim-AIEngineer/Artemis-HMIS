/**
 * Result lines for the seeded lab tests (LAB-01, docs/33 §6). Names, report sections, result
 * types and answer lists only: units, decimals, methods and normal ranges are for the hospital's
 * pathologist to enter and check (docs/32 §5), so every test starts unchecked. Formulas are
 * limited to plain arithmetic identities (indirect bilirubin = total − direct …).
 * A seeded test that is not listed here gets one line named like the test.
 */
import type { LabOption, LabResultType } from '@hmis/shared';

export interface LabParameterSeed {
  code: string;
  name: string;
  section?: string;
  resultType?: LabResultType;
  options?: LabOption[];
  formula?: string;
}

const REACTIVE: LabOption[] = [
  { label: 'Non-reactive', abnormal: false },
  { label: 'Reactive', abnormal: true },
];
const POS_NEG: LabOption[] = [
  { label: 'Negative', abnormal: false },
  { label: 'Positive', abnormal: false },
];

const n = (code: string, name: string, section?: string): LabParameterSeed => ({
  code,
  name,
  section,
});
const txt = (code: string, name: string, section?: string): LabParameterSeed => ({
  code,
  name,
  section,
  resultType: 'text',
});
const f = (code: string, name: string, formula: string, section?: string): LabParameterSeed => ({
  code,
  name,
  section,
  resultType: 'formula',
  formula,
});

/** By lab test code. */
export const LAB_PARAMETERS: Readonly<Record<string, readonly LabParameterSeed[]>> = {
  CBC: [
    n('HB', 'Haemoglobin'),
    n('TLC', 'Total leucocyte count'),
    n('NEUT', 'Neutrophils', 'Differential count'),
    n('LYMPH', 'Lymphocytes', 'Differential count'),
    n('MONO', 'Monocytes', 'Differential count'),
    n('EOS', 'Eosinophils', 'Differential count'),
    n('BASO', 'Basophils', 'Differential count'),
    n('PLT', 'Platelet count'),
    n('RBC', 'RBC count', 'RBC indices'),
    n('PCV', 'PCV (haematocrit)', 'RBC indices'),
    n('MCV', 'MCV', 'RBC indices'),
    n('MCH', 'MCH', 'RBC indices'),
    n('MCHC', 'MCHC', 'RBC indices'),
    n('RDW', 'RDW-CV', 'RBC indices'),
  ],
  'ABO-RH': [
    {
      code: 'ABO_RH',
      name: 'Blood group & Rh',
      resultType: 'option',
      options: ['A', 'B', 'AB', 'O'].flatMap((g) => [
        { label: `${g} Positive`, abnormal: false },
        { label: `${g} Negative`, abnormal: false },
      ]),
    },
  ],
  'BT-CT': [n('BT', 'Bleeding time'), n('CT', 'Clotting time')],
  'PT-INR': [n('PT', 'Prothrombin time (patient)'), n('PT_CONTROL', 'Control'), n('INR', 'INR')],
  OGTT: [n('G0', 'Fasting (0 h)'), n('G1', '1 hour'), n('G2', '2 hours')],
  ELECTROLYTES: [n('NA', 'Sodium'), n('K', 'Potassium'), n('CL', 'Chloride')],
  LFT: [
    n('TBIL', 'Bilirubin total'),
    n('DBIL', 'Bilirubin direct'),
    f('IBIL', 'Bilirubin indirect', 'TBIL - DBIL'),
    n('SGOT', 'SGOT (AST)'),
    n('SGPT', 'SGPT (ALT)'),
    n('ALP', 'Alkaline phosphatase'),
    n('TP', 'Total protein'),
    n('ALB', 'Albumin'),
    f('GLOB', 'Globulin', 'TP - ALB'),
    f('AG', 'A/G ratio', 'ALB / GLOB'),
  ],
  LIPID: [
    n('TC', 'Total cholesterol'),
    n('TG', 'Triglycerides'),
    n('HDL', 'HDL cholesterol'),
    n('LDL', 'LDL cholesterol'),
    n('VLDL', 'VLDL cholesterol'),
  ],
  'FT3-FT4': [n('FT3', 'Free T3'), n('FT4', 'Free T4')],
  HIV: [{ code: 'HIV', name: 'HIV I & II', resultType: 'option', options: REACTIVE }],
  HBSAG: [{ code: 'HBSAG', name: 'HBsAg', resultType: 'option', options: REACTIVE }],
  HCV: [{ code: 'HCV', name: 'HCV', resultType: 'option', options: REACTIVE }],
  VDRL: [{ code: 'VDRL', name: 'VDRL / RPR', resultType: 'option', options: REACTIVE }],
  UPT: [{ code: 'UPT', name: 'Urine pregnancy test', resultType: 'option', options: POS_NEG }],
  'URINE-RM': [
    txt('COLOUR', 'Colour', 'Physical'),
    txt('APPEARANCE', 'Appearance', 'Physical'),
    n('SG', 'Specific gravity', 'Physical'),
    n('PH', 'pH', 'Physical'),
    txt('PROTEIN', 'Protein', 'Chemical'),
    txt('SUGAR', 'Sugar', 'Chemical'),
    txt('KETONES', 'Ketones', 'Chemical'),
    txt('PUS', 'Pus cells', 'Microscopy'),
    txt('RBC', 'RBC', 'Microscopy'),
    txt('EPI', 'Epithelial cells', 'Microscopy'),
    txt('CASTS', 'Casts', 'Microscopy'),
    txt('CRYSTALS', 'Crystals', 'Microscopy'),
  ],
  'STOOL-RM': [
    txt('COLOUR', 'Colour', 'Physical'),
    txt('CONSISTENCY', 'Consistency', 'Physical'),
    txt('OVA_CYST', 'Ova / cyst', 'Microscopy'),
    txt('PUS', 'Pus cells', 'Microscopy'),
    txt('RBC', 'RBC', 'Microscopy'),
  ],
  'URINE-CULTURE': [{ code: 'CULTURE', name: 'Urine culture', resultType: 'culture' }],
};

/** Panels listed in docs/16 §1 and docs/33 §6, by lab test code. Prices stay per test. */
export const LAB_PANELS: readonly { code: string; name: string; tests: readonly string[] }[] = [
  {
    code: 'ANC',
    name: 'ANC profile',
    tests: ['HB', 'ABO-RH', 'HIV', 'HBSAG', 'VDRL', 'HCV', 'URINE-RM'],
  },
  {
    code: 'PREOP',
    name: 'Pre-op profile',
    tests: ['CBC', 'BT-CT', 'RBS', 'UREA', 'CREAT', 'HIV', 'HBSAG', 'HCV', 'URINE-RM', 'ABO-RH'],
  },
  { code: 'THYROID', name: 'Thyroid profile', tests: ['TSH', 'FT3-FT4'] },
];

/** A parameter code for a single-line test: the test code as an identifier (`PT-INR` → `PT_INR`). */
export const singleParameterCode = (testCode: string): string => {
  const c = testCode
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (/^[A-Z]/.test(c) ? c : `T_${c}`).slice(0, 16);
};
