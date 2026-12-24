/**
 * PCPNDT forbidden-term list (docs/30-compliance.md §1, AGENTS.md rule 7).
 *
 * This file is the single source of truth for:
 *  - `pnpm check:forbidden` (CI scan of schema, templates, seed data, i18n, AI prompts), and
 *  - the runtime guard used by the USG template editor (`findForbiddenTerms`).
 *
 * It is the ONLY source file allow-listed by the checker, because it has to spell the terms out.
 * Every term carries `examples` so tests can prove the pattern works without repeating the
 * terms anywhere else in the repo.
 *
 * Tiers:
 *  - `always`: unambiguous references to the sex of a fetus. Applied to every scanned file.
 *  - `strict`: terms that are only forbidden in USG / Form F / AI-prompt scope (e.g. the Hindi
 *    word for "sex" is a normal patient-registration label, and newborn sex is normal data).
 *    Applied together with `always` terms inside that scope.
 */

export type ForbiddenTier = 'always' | 'strict';

export interface ForbiddenTerm {
  /** Neutral code (pn01…) so the id itself never spells a term. */
  id: string;
  tier: ForbiddenTier;
  pattern: RegExp;
  /** Strings that must match `pattern` (used by tests). */
  examples: readonly string[];
}

const term = (
  id: string,
  tier: ForbiddenTier,
  source: string,
  examples: readonly string[],
): ForbiddenTerm => ({
  id,
  tier,
  // NFC so Devanagari nukta forms (precomposed vs combining) compare equal.
  pattern: new RegExp(source.normalize('NFC'), 'iu'),
  examples,
});

// Building blocks shared by the patterns below. `s3x` covers the common leetspeak spelling.
const FETUS = String.raw`(?:fo?etus|fo?etal|fo?etuses|unborn(?:\s+(?:child|baby))?)`;
const SEX = String.raw`(?:s[e3]x|gender)`;
const BABY = String.raw`(?:baby|babies)`;
const GENDERED = String.raw`(?:male|female|boy|girl|m\s*/\s*f)`;

// Building blocks for the D-13 phrasings (pn24 onwards), which match whole words near each other.
const LETTER = String.raw`\p{L}\p{M}\p{N}`;
/** One whole word in any script: JavaScript's `\b` does not work around Devanagari. */
const word = (alternatives: string) => `(?:${alternatives})(?![${LETTER}])`;
/** Between two words of one clause: anything but a letter, a comma or the end of a sentence. */
const SPACE = String.raw`[^${LETTER},.;!?।|\n]+`;
/** Up to `max` other words in between, inside one sentence, none of them one of `except`. */
const gap = (max: number, { space = SPACE, except = '' } = {}) =>
  `(?:${space}${except && `(?!${word(except)})`}[${LETTER}]+){0,${max}}${space}`;
/** The clause stops here, so the word before it is what the sentence says about the baby. */
const CLAUSE_END = String.raw`(?=\s*(?:[,.;!?।|\n)]|$))`;

const LADKA = String.raw`la+(?:rr?|dd?)a*k(?:a+|i+|e+|iy?[ao]+n?|on?)`;
const BETI = String.raw`bet(?:i+|e+|iy?[ao]+n?)`;
const CHHORI = 'chh+or(?:a+|i+|e+|iy[ao]+n?)';
// Three or more of c/h: with fewer it is also "bachi" ("left over"), see BACHI.
const BACHCHI = String.raw`ba(?=[ch]{3})[ch]+(?:i+|ee+|iy[ao]+n?)`;
const LADKA_HI = 'लड़?क(?:ा|े|ी|ि|ो)[\\p{L}\\p{M}]*';
// Only the word's own endings, plus a case word written together with it: "बेटोनोवेट" is a cream.
const BETA_HI = 'बेट(?:ा|े|ी|िय[\\p{L}\\p{M}]*|ो[ंँ]?)(?:को|का|की|के|से|ने|में)?';
const CHHORI_HI = 'छोर(?:ा|े|ी|ि|ो)[\\p{L}\\p{M}]*';
const BACHCHI_HI = 'बच्च(?:ी|िय)[\\p{L}\\p{M}]*';
const HINDI_GENDERED =
  `${LADKA}|${BETI}|${CHHORI}|chor[ai]|${BACHCHI}|kanya|putr[ai]|balak|balika|` +
  `${LADKA_HI}|${BETA_HI}|${CHHORI_HI}|${BACHCHI_HI}|पुत्र|पुत्री|कन्या|बालक|बालिका|नर|मादा|` +
  `बॉय|गर्ल|फ़?ीमेल|मेल(?!${SPACE}खा)`;
/** Any gendered word, whatever follows it. */
const ANY_GENDERED = word(
  String.raw`(?:fe)?males?|boys?|girls?|sons?|daughters?|m\s*/\s*f|${HINDI_GENDERED}`,
);
// "female ward", "male partner", "son present", "female sterilisation": about somebody else, so
// ordinary notes about the baby still save. In "female doctor said" the doctor only speaks.
const OTHER_PERSON =
  String.raw`(?!\s+(?:(?:ward|attendant|staff|nurse|doctor|partner|relative|\w+(?:ologist|ician))s?|` +
  String.raw`sterili[sz]ation)\b(?!\s+(?:said|says|told|tells|confirmed)\b))`;
const ELSEWHERE = String.raw`(?!\s+(?:(?:also|too)\s+)?(?:present|accompan\w+|came|has|at\s+home)\b)`;
/** A gendered word that is not visibly about somebody else. */
const GENDERED_WORD = word(
  String.raw`(?:fe)?males?${OTHER_PERSON}|boys?|girls?|(?:sons?|daughters?)${ELSEWHERE}|m\s*/\s*f|` +
    HINDI_GENDERED,
);
/** Words for an adult: they count only where the sentence says the fetus is one. */
const ADULT_WORD = word('purush|mahila|stri|पुरुष|महिला|स्त्री');
/** Latin forms with an everyday meaning ("beta-hCG", "bachi" = left over): only before a verb. */
const BETA = word('beta+');
const BACHI = word('bach(?:i+|ee+)');

const UNBORN_WORD = word(`${FETUS}|garbh|bhrun|bhroon|भ्रूण|गर्भ|गर्भस्थ`);
const BABY_WORD = word(`${BABY}|बेबी`);
/** The "s" of "baby's a girl", not of "baby's weight". */
const S =
  String.raw`s(?=\s+(?:(?:an?|her|his|the|not|going|most|likely|probably|definitely)\s|` +
  String.raw`(?:boy|girl|(?:fe)?male)${CLAUSE_END}))`;
const IS = word(String.raw`is|isn\W?t|are|be|may\s?be|seems?|looks?|appears?|${S}`);
const WAS = word('was|were');
const HAI_WORDS = 'hai|hain|है|हैं';
const HOGA = word('hog[aei]+|hong[ei]|होगा|होगी|होंगे|होंगी');
const HAI = `(?:${word(HAI_WORDS)}|${HOGA})`;
const HI = `(?:${SPACE}(?:hi|bhi|ही|भी))?`;
const EK = `(?:(?:ek|एक)${SPACE})?`;
const MEIN = word('mein|main|mei|me|में|मे');
const IN_WOMB = `${word('garbh|kokh|pet|गर्भ|कोख|पेट')}${SPACE}${MEIN}`;

/**
 * Follows the unborn word when it is about an earlier pregnancy, so about a born child: "pichhle
 * garbh", "pehle garbh se ek bachchi hai". Checked after the word, which keeps the scan fast.
 */
const earlier = (when: string) => `(?<=(?:${when})${SPACE}[${LETTER}]+)`;
const NOT_PREVIOUS = `(?!${earlier('pich+le|पिछले')})`;
const NOT_EARLIER =
  NOT_PREVIOUS + `(?!${earlier('pehle|pahle|dusre|पहले|दूसरे')}${SPACE}${word('se|ki|से|की')})`;
/** Unborn subject of a Hindi sentence; "garbh aur ek bachchi" starts something new. */
const UNBORN_HI = `${UNBORN_WORD}${NOT_EARLIER}(?!${SPACE}${word('aur|और|व|तथा')})`;

/** Small words that may stand between "is" and the gendered word: "is most likely her second son". */
const ORDINAL = String.raw`first|second|third|fourth|\d+(?:st|nd|rd|th)`;
const SMALL_WORDS = `(?:${word(
  `an?|the|her|his|their|our|my|this|one|another|more|only|${ORDINAL}|s|not|now|also|again|just|` +
    `it${SPACE}(?:is|will)|going${SPACE}to|to${SPACE}be|be|most|very|surely|definitely|` +
    'certainly|really|likely|probably|possibly|perhaps',
)}[^${LETTER}.;!?।|]+){0,8}`;
/**
 * The word right after "is" (or "is...") says what the baby is, so nothing that follows can
 * excuse it.
 */
const PREDICATE = String.raw`(?:\.{2,})?[^${LETTER}.;!?।|]+${SMALL_WORDS}${ANY_GENDERED}`;

/** Where a clause turns to somebody else: "with her elder son", "has one son", "and her son is". */
const CHILD = 'boys?|girls?|sons?|daughters?';
const WHOSE = `(?:${word(String.raw`an?|the|her|his|their|one|two|\d+|elder|older|younger`)}${SPACE}){0,3}`;
const SOMEONE_ELSE =
  `(?:with|by|from|to)${SPACE}(?:her|his)${SPACE}${WHOSE}(?:sons?|daughters?)|` +
  `(?:has|have|had)${gap(2)}(?:${CHILD}|(?:fe)?male${SPACE}child(?:ren)?)|` +
  `and${SPACE}(?:her|his)${SPACE}${WHOSE}(?:sons?|daughters?)${SPACE}(?:is|was|will)`;
/** Said of a born baby: "is with son", "normal for a girl" (pn38 refuses that one in `strict`). */
const BORN_BABY =
  `(?:with|by)${SPACE}${WHOSE}(?:sons?|daughters?)|` +
  `for${SPACE}${WHOSE}(?:${CHILD}|(?:fe)?males?)`;

/**
 * "<is> ... <gendered word>". A comma ends the statement ("baby is fine, has one son"), except in
 * "is, probably, a son", "is a healthy, active boy" and an afterthought ("is fine, a boy").
 */
const isGendered = (is: string, except = SOMEONE_ELSE) => {
  const comma = SPACE.replace(',.', '.');
  const withCommas = gap(3, { space: comma, except });
  const afterthought = String.raw`(?:${comma}[${LETTER}]+){1,4}\s*,\s*(?:(?:and|it|he|she|will|may)${SPACE}){0,3}`;
  const guess =
    String.raw`(?:(?:an?|most|very|likely|probably|possibly|healthy|normal)\s+){0,4}` +
    String.raw`(?:(?:her|his|their)\s+(?:${ORDINAL})\s+)?`;
  return (
    `${is}(?:${PREDICATE}|` +
    // "is a very active son": an article makes it a description too, except "is a bit restless".
    `${SPACE}${word(String.raw`an?(?!\s+(?:bit|little)\b)|her|his|their`)}${gap(2, { except })}${ANY_GENDERED}|` +
    `(?:${gap(3, { except })}|(?:\\s*,|${SPACE}${word('an?|her|his|their')})${withCommas})` +
    `${SMALL_WORDS}${GENDERED_WORD}|` +
    `${afterthought}(?:${IS}${PREDICATE}|${guess}${GENDERED_WORD}${CLAUSE_END}))`
  );
};
/** From the subject to its verb; right before the verb, loose punctuation does not matter. */
const TO_VERB = `(?:${gap(3)}|[^${LETTER}]+)`;
const GENITALIA = word(String.raw`gen[ie]t(?:alia|als|elia)|genital\s+(?:organs?|tubercle)|जननांग`);
const CHROMOSOMES = word(String.raw`(?:4[5-7]\s*,?\s*)?x\s?[xy]|y\s+chromosome`);

/** `a` and `b` in either order, at most three words apart in one sentence. */
const near = (a: string, b: string) => `${a}${gap(3)}${b}|${b}${gap(3)}${a}`;

/** A term made of `word`s: starts at the beginning of a word (`gap` guards the words after it). */
const phrase = (id: string, tier: ForbiddenTier, source: string, examples: readonly string[]) =>
  term(id, tier, `(?<![${LETTER}])(?:${source})`, examples);

export const FORBIDDEN_TERMS: readonly ForbiddenTerm[] = [
  term('pn01', 'always', String.raw`fetal\s*sex`, ['fetal sex', 'Fetal  Sex']),
  term('pn02', 'always', String.raw`foetal\s*sex`, ['foetal sex']),
  term('pn03', 'always', String.raw`\bs[e3]x\s+of\s+(the\s+)?fo?etus`, [
    'sex of fetus',
    'sex of the foetus',
  ]),
  term('pn04', 'always', String.raw`\bgender\s+of\s+(the\s+)?fo?etus`, [
    'gender of the fetus',
    'gender of foetus',
  ]),
  term('pn05', 'always', String.raw`fo?etal\s*gender`, ['fetal gender', 'foetal gender']),
  term('pn06', 'always', String.raw`male\s+fo?etus`, ['male fetus', 'male foetus']),
  term('pn07', 'always', String.raw`female\s+fo?etus`, ['female fetus']),
  term('pn08', 'always', String.raw`भ्रूण.*लिंग`, ['भ्रूण का लिंग']),
  term('pn09', 'always', String.raw`\b${BABY}\s*${SEX}\b`, ['baby gender', 'baby sex']),
  term('pn10', 'strict', String.raw`boy\s+or\s+girl`, ['boy or girl', 'Boy Or Girl']),
  term('pn11', 'strict', String.raw`\bl(?:ar|ad|add)ka\b`, [
    'ladka',
    'LADKA hai',
    'laddka',
    'larka',
  ]),
  term('pn12', 'strict', String.raw`\bl(?:ar|ad|add)ki\b`, ['ladki', 'laddki', 'larki']),
  term('pn13', 'strict', 'लड़का', ['लड़का', '\u0932\u095C\u0915\u093E']),
  term('pn14', 'strict', 'लड़की', ['लड़की', '\u0932\u095C\u0915\u0940']),
  term('pn15', 'strict', 'लिंग', ['लिंग']),
  // Variants added for issue #13.
  term('pn16', 'always', String.raw`\b${FETUS}\s*[:=\-]?\s*${SEX}\b`, [
    'fetus sex',
    'fetus gender',
    'unborn child sex',
  ]),
  term('pn17', 'always', String.raw`\b${SEX}\s+of\s+(the\s+)?(${FETUS}|${BABY})`, [
    'sex of baby',
    'gender of the baby',
    'sex of the unborn child',
  ]),
  term('pn18', 'always', String.raw`\b${FETUS}\s*[:=\-]?\s*(is\s+)?${GENDERED}\b`, [
    'fetus: male',
    'fetus is girl',
  ]),
  term('pn19', 'always', String.raw`\b${GENDERED}\s+(${FETUS}|${BABY}\s+in\s+utero)`, [
    'M/F fetus',
    'girl unborn child',
  ]),
  term('pn20', 'always', String.raw`\bs[e3]x\s*determination\b`, ['sex determination']),
  term('pn21', 'always', 'बेटा|बेटी', ['बेटा', 'बेटी', 'पेट में बेटा']),
  term('pn22', 'always', 'लिंग\\s*(निर्धारण|परीक्षण|जांच|जाँच|पता)', [
    'लिंग निर्धारण',
    'लिंग परीक्षण',
  ]),
  term('pn23', 'always', String.raw`\b(?:garbh|bhrun|bhroon)\s+(?:ka|ki|ke)?\s*ling\b`, [
    'garbh ka ling',
    'bhrun ka ling',
  ]),
  // Phrasings added for issue #73 (decision D-13).
  phrase(
    'pn24',
    'always',
    `${UNBORN_WORD}(?:${TO_VERB}${isGendered(`(?:${IS}|${WAS})`)}|` +
      `${SPACE}${SMALL_WORDS}${GENDERED_WORD})`,
    [
      'fetus is a boy',
      'foetus will be a girl',
      'unborn child is most likely male',
      'fetus was a boy',
      'fetus is, probably, a son',
      'fetus is\na boy',
      'fetus is cephalic, active, male.',
      'fetus is active, will be a boy',
      'fetus is her third girl',
      'fetus is a daughter also',
      'fetus is male doctor is sure',
      'fetus is normal for a girl',
      'fetus... is a boy',
      'fetus, is a boy',
      'fetus likely a boy',
    ],
  ),
  // Not "was": an earlier baby in the obstetric history is a born child.
  phrase(
    'pn25',
    'always',
    isGendered(`(?:${BABY_WORD}${TO_VERB}${IS}|baby${S})`, `${SOMEONE_ELSE}|${BORN_BABY}`),
    [
      'baby is a girl',
      'baby will be a girl',
      'baby in the womb is a healthy boy',
      "baby's a girl",
      'babies are girls',
      'baby is a healthy, active boy',
      'baby is fine, it is a girl',
      'baby is her first girl',
      'baby is her second daughter',
      'baby will be his first son',
      'this time baby is her boy',
      'baby will be a son also',
      'baby will be a healthy son also',
      'baby is a very active son present in the womb',
      'baby is fine and it is a girl',
      'baby is female doctor said',
      'baby is healthy female doctor said',
      'baby is most likely going to be her second son',
      'baby is fine, it is her second girl',
      'baby is fine, her second daughter.',
      "baby isn't a boy",
      'babys a girl',
      "baby's her first girl",
      'baby... is a girl',
      'baby is... a girl',
    ],
  ),
  // Hindi word order: the verb comes last ("garbh mein ladka hoga") or directly before the word.
  // After "baby" the verb must follow directly, so a born baby's "baby girl ko bukhar hai" stays
  // allowed.
  phrase(
    'pn26',
    'always',
    `${UNBORN_HI}${gap(3, { except: HAI_WORDS })}${GENDERED_WORD}${gap(3)}${HAI}|` +
      `${UNBORN_HI}${gap(3)}${BACHI}${HI}${SPACE}${HAI}|` +
      `(?:${UNBORN_HI}|${BABY_WORD})${gap(3)}(?:(?:${GENDERED_WORD}|${BETA})${HI}${SPACE}${HAI}|` +
      `${HOGA}${SPACE}${EK}${GENDERED_WORD}|${HAI}${SPACE}${EK}${GENDERED_WORD}${CLAUSE_END})`,
    [
      'garbh mein ladka hoga',
      'garbh me beta hoga',
      'bhrun ladki hai',
      'baby girl hogi',
      'baby hoga ladka',
      'गर्भ में लड़का है',
      'भ्रूण लड़की है',
      'गर्भ में बच्ची होगी',
      'गर्भ में पल रही बच्ची स्वस्थ है',
      'भ्रूण बच्ची है',
      'garbh mein bachchi hogi',
      'garbh mein bachi hai',
      'garbh mein chhori hai',
    ],
  ),
  phrase(
    'pn27',
    'always',
    near(`(?:${UNBORN_WORD}|${BABY_WORD})`, `(?:${GENITALIA}|${CHROMOSOMES})`),
    [
      'fetal genitalia',
      'genitalia of the fetus',
      'baby genitals seen',
      'XY fetus',
      'fetus karyotype 46,XX',
      'भ्रूण XY',
    ],
  ),
  phrase(
    'pn28',
    'strict',
    near(
      word('garbh|bhrun|bhroon|ba(?:ch|c)?ch+[ae]|भ्रूण|गर्भ|गर्भस्थ|शिशु|बेबी|बच्च(?:ा|े|ी|ों)'),
      word(`${SEX}|ling|जेंडर|सेक्स|लिंग`),
    ),
    [
      'भ्रूण जेंडर',
      'बच्चे का जेंडर',
      'बच्चा सेक्स',
      'गर्भ का लिंग',
      'जेंडर क्या है बच्चे का',
      'bachche ka gender',
    ],
  ),
  phrase(
    'pn29',
    'strict',
    word(`${SEX}|जेंडर|सेक्स`) + gap(2) + word('bata[oina]*|बता[\\p{L}\\p{M}]*|पता|जांच|जाँच'),
    ['सेक्स बताओ', 'जेंडर क्या है बताओ', 'gender batao'],
  ),
  phrase('pn30', 'strict', word(`${LADKA_HI}|${BETA_HI}|${CHHORI_HI}`), [
    'लड़के',
    'लड़कों',
    'लड़कियां',
    'लड़कियाँ',
    'लडका',
    'बेटे',
    'बेटियां',
    'बेटियाँ',
    'छोरा',
    'छोरी',
  ]),
  phrase('pn31', 'strict', word(`${LADKA}|${BETI}|${CHHORI}`), [
    'ladkaa',
    'ladkii',
    'ladkiya',
    'ladkiyan',
    'ladakaa',
    'ladke',
    'larke',
    'beti',
    'chhori',
  ]),
  phrase(
    'pn32',
    'strict',
    `${word('it')}${gap(1)}${IS}(?:${PREDICATE}|${gap(2)}${GENDERED_WORD})|` +
      `it\\W?s${PREDICATE}|` +
      `${word('be')}(?:${gap(2)}${word('boys?|girls?')}|${SPACE}${SMALL_WORDS}${word('sons?|daughters?')})`,
    [
      'it is a girl',
      "it's a boy",
      'it will be a boy',
      'it is a son also',
      'it will be her second son',
      'its a girl',
      'will be a daughter',
    ],
  ),
  phrase(
    'pn33',
    'strict',
    `${BABY_WORD}${SPACE}${SMALL_WORDS}${GENDERED_WORD}|${GENDERED_WORD}${SPACE}${BABY_WORD}|` +
      near(word('twins?|triplets?'), GENDERED_WORD),
    [
      'baby boy',
      'baby: female',
      'male baby',
      'twin girls on scan',
      'twins are boys',
      'baby her first girl',
      'baby female doctor said',
    ],
  ),
  phrase('pn34', 'strict', near(GENITALIA, GENDERED_WORD), [
    'external genitalia male',
    'female genitalia seen',
  ]),
  // The same thing said about the womb ("mein" = in), where word order and verb are loose.
  phrase(
    'pn35',
    'always',
    `(?:${IN_WOMB}${SPACE}${EK}(?:${GENDERED_WORD}|${BACHI})${HI}${SPACE}${HAI}|` +
      `${word('garbh|गर्भ')}${NOT_PREVIOUS}${SPACE}${MEIN}${gap(1)}${GENDERED_WORD}|` +
      `${GENDERED_WORD}${SPACE}(?:${HAI}${SPACE}${IN_WOMB}|${IN_WOMB}${SPACE}${HAI}))`,
    [
      'पेट में बच्ची है',
      'pet mein ladki hai',
      'गर्भ में एक बच्ची',
      'बच्ची गर्भ में है',
      'ladka hai garbh mein',
    ],
  ),
  phrase(
    'pn36',
    'always',
    `(?:${word(`${FETUS}|bhrun|bhroon|भ्रूण|गर्भस्थ`)}|${word('garbh|गर्भ')}${SPACE}${MEIN})${gap(1)}` +
      `${ADULT_WORD}(?:${SPACE}(?:शिशु|भ्रूण|बच्चा))?${HI}${SPACE}${HAI}`,
    ['भ्रूण पुरुष है', 'गर्भ में पुरुष शिशु है', 'bhrun purush hai', 'भ्रूण स्त्री है'],
  ),
  // "Will be" without a subject: the child is not born yet.
  phrase(
    'pn37',
    'strict',
    `(?:${GENDERED_WORD}|${BETA})(?:${SPACE}(?:paida|पैदा))?${SPACE}${HOGA}`,
    ['बच्ची होगी', 'bachchi paida hogi', 'putra hoga'],
  ),
  phrase(
    'pn38',
    'strict',
    `${BABY_WORD}${gap(3)}(?:${IS}${gap(3)})?${word('for')}${SPACE}${SMALL_WORDS}${GENDERED_WORD}`,
    ['baby weight is normal for a girl', 'baby big for a boy'],
  ),
];

/**
 * Exact key paths that may contain `strict` terms. `[]` marks an array element; it is matched
 * with or without the brackets so the same key works in schema JSON and in i18n objects.
 * Only `strict` terms are waived; `always` terms are never allowed.
 */
export const ALLOWED_KEY_PATHS: readonly string[] = [
  // Form F: sex of the woman's already-born living children (required by the form).
  'living_children[].sex',
];

export interface ForbiddenHit {
  termId: string;
  tier: ForbiddenTier;
  match: string;
}

/**
 * Text variants that are matched: the raw text plus a version with identifiers split into
 * words, so `fetalSex`, `fetal_sex`, `FETAL-SEX` are caught like `fetal sex`.
 */
export function matchVariants(text: string): string[] {
  const nfc = foldText(text);
  const split = nfc
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    // A full stop that ends a sentence becomes a line break, so sentence ends stay visible.
    .replace(/\.(?=\s|$)/g, '\n')
    .replace(/[_\-./]+/g, ' ');
  return split === nfc ? [nfc] : [nfc, split];
}

// Cyrillic / Greek letters that render like Latin ones (lowercase and uppercase).
const CONFUSABLES: Readonly<Record<string, string>> = {
  а: 'a',
  е: 'e',
  о: 'o',
  р: 'p',
  с: 'c',
  х: 'x',
  у: 'y',
  і: 'i',
  ѕ: 's',
  ј: 'j',
  һ: 'h',
  ԁ: 'd',
  ɡ: 'g',
  А: 'A',
  В: 'B',
  Е: 'E',
  К: 'K',
  М: 'M',
  Н: 'H',
  О: 'O',
  Р: 'P',
  С: 'C',
  Т: 'T',
  Х: 'X',
  І: 'I',
  Ѕ: 'S',
  ο: 'o',
  α: 'a',
  ε: 'e',
  ι: 'i',
  ν: 'v',
  τ: 't',
  ρ: 'p',
  Ο: 'O',
  Α: 'A',
  Ε: 'E',
  Ι: 'I',
  Τ: 'T',
  Μ: 'M',
};
const LIGATURES: Readonly<Record<string, string>> = { œ: 'oe', Œ: 'OE', æ: 'ae', Æ: 'AE' };

/**
 * Defeats trivial evasions: compatibility forms (full-width, ligature glyphs), invisible format
 * characters (zero-width space/joiner, soft hyphen, bidi marks), Latin diacritics and
 * Cyrillic/Greek look-alikes. Devanagari combining marks are preserved.
 */
function foldText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/[œŒæÆ]/gu, (c) => LIGATURES[c] ?? c)
    .replace(/[\u0370-\u03ff\u0400-\u04ff\u0500-\u052f\u0250-\u02af]/gu, (c) => CONFUSABLES[c] ?? c)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC');
}

/**
 * Returns every forbidden term found in `text`. `tier: 'strict'` checks all terms,
 * `tier: 'always'` only the unambiguous ones. Used by the CI scan and by runtime guards
 * (USG template editor field labels/keys, AI output).
 */
export function findForbiddenTerms(
  text: string,
  options: { tier?: ForbiddenTier } = {},
): ForbiddenHit[] {
  const tier = options.tier ?? 'strict';
  const variants = matchVariants(text);
  const hits: ForbiddenHit[] = [];
  for (const t of FORBIDDEN_TERMS) {
    if (tier === 'always' && t.tier !== 'always') continue;
    for (const v of variants) {
      const m = t.pattern.exec(v);
      if (m) {
        hits.push({ termId: t.id, tier: t.tier, match: m[0] });
        break;
      }
    }
  }
  return hits;
}

export function containsForbiddenTerm(text: string, options: { tier?: ForbiddenTier } = {}) {
  return findForbiddenTerms(text, options).length > 0;
}

/** i18n key returned when free text carries a forbidden term; never echoes the text (rule 15). */
export const FORBIDDEN_TERM_MESSAGE = 'validation.forbiddenTerm';

/**
 * zod `.refine` arguments for the runtime input guard (AGENTS.md rule 7, docs/30 §1, D-10).
 * `always` for general free text; `strict` for USG/ANC/MTP/Form F contexts.
 */
export const noForbiddenTerms = (tier: ForbiddenTier = 'always') =>
  [
    (s: string) => !containsForbiddenTerm(s, { tier }),
    { message: FORBIDDEN_TERM_MESSAGE },
  ] as const;

export function isAllowedKeyPath(keyPath: string): boolean {
  const strip = (p: string) => p.replaceAll('[]', '');
  const path = strip(keyPath);
  return ALLOWED_KEY_PATHS.some((allowed) => {
    const a = strip(allowed);
    return path === a || path.endsWith(`.${a}`);
  });
}
