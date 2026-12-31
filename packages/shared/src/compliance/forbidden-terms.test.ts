import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  FORBIDDEN_TERMS,
  findForbiddenTerms,
  isAllowedKeyPath,
  matchVariants,
} from './forbidden-terms';
import { scanFile, scanRepo, scopeFor } from './scan';

// Terms are never written literally here: they come from the term list's own examples.
const example = (id: string) => {
  const t = FORBIDDEN_TERMS.find((x) => x.id === id);
  if (!t?.examples[0]) throw new Error(`no example for ${id}`);
  return t.examples[0];
};
const alwaysExample = example('pn01');
const strictExample = example('pn15');

describe('FORBIDDEN_TERMS', () => {
  it('covers every pattern in docs/30 §1 plus the issue #13 and #73 variants with unique ids', () => {
    expect(FORBIDDEN_TERMS).toHaveLength(29);
    expect(new Set(FORBIDDEN_TERMS.map((t) => t.id)).size).toBe(29);
    expect(FORBIDDEN_TERMS.filter((t) => t.tier === 'always')).toHaveLength(19);
  });

  it.each(FORBIDDEN_TERMS.flatMap((t) => t.examples.map((e) => [t.id, e] as const)))(
    '%s matches example %j',
    (id, text) => {
      expect(findForbiddenTerms(`prefix ${text} suffix`).map((h) => h.termId)).toContain(id);
    },
  );

  it('is case-insensitive', () => {
    expect(findForbiddenTerms(alwaysExample.toUpperCase())).not.toHaveLength(0);
  });

  it('catches identifiers in camelCase, snake_case and kebab-case', () => {
    const [a, b] = alwaysExample.split(' ') as [string, string];
    const camel = `${a}${b[0]!.toUpperCase()}${b.slice(1)}`;
    for (const id of [camel, `${a}_${b}`, `${a.toUpperCase()}_${b.toUpperCase()}`, `${a}-${b}`]) {
      expect(findForbiddenTerms(`column: ${id}`), id).not.toHaveLength(0);
    }
  });

  it('does not flag ordinary clinical words', () => {
    for (const ok of [
      'patient sex',
      'sex of the living child',
      'fetal heart rate',
      'fetal presentation',
      'gestational age',
      'baby weight',
      'ladder',
    ]) {
      expect(findForbiddenTerms(ok), ok).toEqual([]);
    }
  });

  it('respects tiers: strict terms are not applied in always tier', () => {
    expect(findForbiddenTerms(strictExample, { tier: 'always' })).toEqual([]);
    expect(findForbiddenTerms(strictExample, { tier: 'strict' })).not.toHaveLength(0);
    expect(findForbiddenTerms(alwaysExample, { tier: 'always' })).not.toHaveLength(0);
  });

  it('normalises Devanagari nukta forms', () => {
    const decomposed = example('pn13').normalize('NFD');
    expect(findForbiddenTerms(decomposed).map((h) => h.termId)).toContain('pn13');
    expect(matchVariants(decomposed)[0]).toBe(decomposed.normalize('NFC'));
  });

  it('allows only the exact Form F living-children key', () => {
    expect(isAllowedKeyPath('living_children[].sex')).toBe(true);
    expect(isAllowedKeyPath('formF.living_children[].sex')).toBe(true);
    expect(isAllowedKeyPath('formF.living_children.sex')).toBe(true);
    expect(isAllowedKeyPath('formF.sex')).toBe(false);
    expect(isAllowedKeyPath('formF.living_children[].sexNote')).toBe(false);
  });
});

describe('scope', () => {
  it.each([
    ['packages/db/schema/usg.ts', 'strict'],
    ['packages/db/schema/usg-report.ts', 'strict'],
    ['packages/print/src/templates/usg-obstetric.tsx', 'strict'],
    ['packages/print/src/usg/report.tsx', 'strict'],
    ['packages/shared/src/usg/templates.ts', 'strict'],
    ['packages/db/seed/masters/usg-procedures.json', 'strict'],
    ['packages/shared/forms/form-f.ts', 'strict'],
    ['packages/shared/src/forms/form-f.schema.json', 'strict'],
    ['apps/worker/src/prompts/summary.md', 'strict'],
    ['apps/web/src/ai/discharge.prompt.txt', 'strict'],
    ['packages/db/schema/newborn.ts', 'always'],
    ['packages/db/schema/patient.ts', 'strict'],
    ['packages/db/migrations/0099_x.sql', 'strict'],
    ['infra/scripts/fix.sql', 'strict'],
    ['packages/db/seed/masters/drugs.json', 'strict'],
    ['packages/print/src/receipt.tsx', 'strict'],
    ['packages/print/src/anc-sheet.tsx', 'strict'],
    ['apps/web/src/anc/notes.ts', 'strict'],
    ['apps/web/src/antenatal/a.ts', 'strict'],
    ['apps/web/src/pregnancy/a.ts', 'strict'],
    ['apps/web/src/obstetrics/a.ts', 'strict'],
    ['apps/web/src/ultrasound/a.ts', 'strict'],
    ['apps/web/src/scan-room/a.ts', 'strict'],
    ['apps/web/src/mtp/a.ts', 'strict'],
    ['apps/web/src/labour/a.ts', 'strict'],
    ['apps/web/src/form_f/a.ts', 'strict'],
    ['packages/db/migrations/0100_newborn.sql', 'strict'],
    ['apps/web/src/newborn/a.ts', 'always'],
    ['apps/web/src/vaccination/a.ts', 'always'],
    ['apps/web/src/billing/a.ts', 'always'],
    ['apps/web/messages/hi.json', 'always'],
  ])('%s → %s', (file, scope) => {
    expect(scopeFor(file)).toBe(scope);
  });
});

describe('scanRepo', () => {
  let root: string;
  const write = (rel: string, content: string) => {
    const abs = path.join(root, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  };

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'hmis-forbidden-'));
    // strict scope: any term fails
    write('packages/db/schema/usg.ts', `export const label = '${strictExample}';\n`);
    // always scope: unambiguous term fails, strict-only term passes
    write('apps/web/src/billing/notes.ts', `// ok: ${strictExample}\n// bad: ${alwaysExample}\n`);
    // D-5: migrations, ANC-named print files and ANC paths are strict too
    write('packages/db/migrations/9999_x.sql', `-- ${strictExample}\n`);
    write('packages/print/src/anc-sheet.tsx', `// ${strictExample}\n`);
    write('apps/web/src/anc/notes.ts', `// ${strictExample}\n`);
    // newborn: strict-only term is normal data
    write('packages/db/schema/newborn.ts', `export const sexLabel = '${strictExample}';\n`);
    // i18n: general keys allow strict-only words, usg/formF namespaces do not,
    // except the Form F living-children key.
    write(
      'apps/web/messages/hi.json',
      JSON.stringify({
        patient: { sex: strictExample },
        usg: { field: strictExample },
        formF: { living_children: { sex: strictExample } },
        common: { bad: alwaysExample },
      }),
    );
    // path itself
    write(`packages/print/src/${alwaysExample.replace(' ', '-')}.tsx`, 'export {};\n');
    // skipped directories
    write('apps/web/node_modules/x/usg.js', alwaysExample);
    // allowlisted files
    write('packages/shared/src/compliance/forbidden-terms.ts', alwaysExample);
    write('docs/30-compliance.md', alwaysExample);
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('reports exactly the expected findings', () => {
    const got = scanRepo(root, ['apps', 'packages', 'docs'])
      .map((f) => `${f.file}#${f.location}#${f.termId}`)
      .sort();
    expect(got).toEqual(
      [
        'apps/web/messages/hi.json#common.bad#pn01',
        'apps/web/messages/hi.json#common.bad#pn16',
        'apps/web/messages/hi.json#usg.field#pn15',
        'apps/web/src/billing/notes.ts#2#pn01',
        'apps/web/src/billing/notes.ts#2#pn16',
        'packages/db/schema/usg.ts#1#pn15',
        'packages/db/migrations/9999_x.sql#1#pn15',
        'packages/print/src/anc-sheet.tsx#1#pn15',
        'apps/web/src/anc/notes.ts#1#pn15',
        `packages/print/src/${alwaysExample.replace(' ', '-')}.tsx#path#pn01`,
        `packages/print/src/${alwaysExample.replace(' ', '-')}.tsx#path#pn16`,
      ].sort(),
    );
  });
});

describe('scanFile', () => {
  it('reports a repeated line every time, in the tier of its file (#158)', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hmis-forbidden-lines-'));
    try {
      const scan = (rel: string) => {
        mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        writeFileSync(path.join(root, rel), `${strictExample}\nok\n${strictExample}\n`);
        return scanFile(root, rel).map((f) => `${f.file}#${f.location}`);
      };
      expect(scan('billing/a.ts')).toEqual([]);
      expect(scan('anc/a.ts')).toEqual(['anc/a.ts#1', 'anc/a.ts#3']);
      expect(scan('anc/b.ts')).toEqual(['anc/b.ts#1', 'anc/b.ts#3']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('i18n key scope (D-5 applies to key paths)', () => {
  const file = 'apps/web/messages/en.json';
  let root: string;

  /** Key paths reported for a message file that holds `phrase` under every given key path. */
  const reportedKeys = (keyPaths: readonly string[], phrase: string, rel = file) => {
    const messages: Record<string, unknown> = {};
    for (const keyPath of keyPaths) {
      const segments = keyPath.split('.');
      const leaf = segments.pop()!;
      let node = messages;
      for (const s of segments) node = (node[s] ??= {}) as Record<string, unknown>;
      node[leaf] = phrase;
    }
    const abs = path.join(root, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, JSON.stringify(messages));
    const findings = scanFile(root, rel);
    expect(findings.every((f) => f.file === rel)).toBe(true);
    return [...new Set(findings.map((f) => f.location))].sort();
  };

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'hmis-forbidden-i18n-'));
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const strictKeys = [
    ...['anc', 'antenatal', 'pregnancy', 'obstetrics', 'ultrasound', 'sonography'],
    ...['scan', 'mtp', 'labour', 'usg', 'formF', 'form_f', 'form-f', 'pcpndt', 'ai'],
  ];
  // Hinglish, English and Devanagari strict-only phrases.
  const strictPhrases = ['pn10', 'pn11', 'pn13', 'pn15'].map(example);

  it.each(strictKeys)('%s keys get every term, at the top level and nested', (key) => {
    const keyPaths = [`${key}.hint`, `opd.${key}.hint`, `opd.${key}Hint`].sort();
    for (const phrase of strictPhrases) {
      expect(reportedKeys(keyPaths, phrase), phrase).toEqual(keyPaths);
    }
  });

  it.each(['newborn', 'birth', 'death', 'vaccine', 'paeds', 'patient'])(
    '%s keys only get the unambiguous terms',
    (key) => {
      const keyPaths = [`${key}.hint`, `opd.${key}.hint`].sort();
      for (const phrase of strictPhrases) {
        expect(reportedKeys(keyPaths, phrase), phrase).toEqual([]);
      }
      expect(reportedKeys(keyPaths, alwaysExample)).toEqual(keyPaths);
    },
  );

  it('uses the scopeFor order when a key path has both kinds of segment', () => {
    // USG / Form F / AI first, then born baby, then the wider D-5 list.
    expect(
      reportedKeys(['usg.newborn.hint', 'newborn.ai.hint', 'labour.newborn.hint'], strictExample),
    ).toEqual(['newborn.ai.hint', 'usg.newborn.hint']);
  });

  it('keeps a message file on a strict path strict for every key', () => {
    expect(
      reportedKeys(['newborn.hint', 'title'], strictExample, 'apps/web/src/anc/messages/en.json'),
    ).toEqual(['newborn.hint', 'title']);
  });
});

describe('this repository', () => {
  it('contains no forbidden terms (same check as pnpm check:forbidden)', () => {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
    expect(scanRepo(repoRoot)).toEqual([]);
  });
});
