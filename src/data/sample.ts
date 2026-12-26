/** Builds a fictional family as GEDCOM text, so the sample goes through the same import as a real file. */
const LINES = [
  {
    m: ['Étienne', 'Jacques', 'Louis', 'François', 'Pierre', 'Antoine', 'Michel', 'Joseph'],
    f: ['Marie', 'Louise', 'Charlotte', 'Geneviève', 'Angélique', 'Thérèse', 'Josephte'],
    s: [
      'Marchand',
      'Delorme',
      'Rivard',
      'Lavigne',
      'Gauthier',
      'Tessier',
      'Beaulieu',
      'Charron',
      'Fontaine',
      'Moreau',
    ],
    p: [
      'Québec, Canada',
      'Trois-Rivières, Québec, Canada',
      'Montréal, Québec, Canada',
      'La Rochelle, France',
    ],
  },
  {
    m: ['Thomas', 'William', 'John', 'Henry', 'Edward', 'Samuel', 'George'],
    f: ['Anne', 'Margaret', 'Elizabeth', 'Alice', 'Catherine', 'Hannah', 'Mary'],
    s: ['Ashworth', 'Whitlock', 'Harding', 'Pembroke', 'Thorne', 'Fairley', 'Osborne', 'Kemp', 'Langley'],
    p: ['Bristol, England', 'York, England', 'Boston, Massachusetts, USA', 'Norwich, England'],
  },
  {
    m: ['Avraham', 'Yitzhak', 'Moshe', 'David', 'Shlomo', 'Yosef', 'Eliezer'],
    f: ['Sarah', 'Rivka', 'Leah', 'Miriam', 'Esther', 'Hana', 'Dvora'],
    s: ['Rosen', 'Halevi', 'Mizrahi', 'Abulafia', 'Toledano', 'Lifshitz', 'Berman', 'Katzir'],
    p: ['Jerusalem', 'Safed', 'Thessaloniki, Greece', 'Vilnius, Lithuania'],
  },
  {
    m: ['Lars', 'Nils', 'Anders', 'Knut', 'Erik', 'Olav', 'Henrik'],
    f: ['Ingrid', 'Kari', 'Marit', 'Astrid', 'Sigrid', 'Anna', 'Gunhild'],
    s: ['Solberg', 'Haugen', 'Nygaard', 'Lund', 'Bakke', 'Strand', 'Dahl', 'Moen'],
    p: ['Bergen, Norway', 'Trondheim, Norway', 'Oslo, Norway', 'Minneapolis, Minnesota, USA'],
  },
]
const HEBREW: Record<string, string> = {
  Avraham: 'אברהם',
  Yitzhak: 'יצחק',
  Moshe: 'משה',
  David: 'דוד',
  Shlomo: 'שלמה',
  Yosef: 'יוסף',
  Eliezer: 'אליעזר',
  Sarah: 'שרה',
  Rivka: 'רבקה',
  Leah: 'לאה',
  Miriam: 'מרים',
  Esther: 'אסתר',
  Hana: 'חנה',
  Dvora: 'דבורה',
  Rosen: 'רוזן',
  Halevi: 'הלוי',
  Mizrahi: 'מזרחי',
  Abulafia: 'אבולעפיה',
  Toledano: 'טולדנו',
  Lifshitz: 'ליפשיץ',
  Berman: 'ברמן',
  Katzir: 'קציר',
}
const TRADES = [
  'Carpenter',
  'Farmer',
  'Weaver',
  'Teacher',
  'Blacksmith',
  'Merchant',
  'Baker',
  'Shipwright',
  'Printer',
]
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

export function sampleGedcom(seed = 7, maxGen = 18): string {
  let state = seed
  const rnd = () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const any = <T>(list: T[]) => list[Math.floor(rnd() * list.length)]
  const day = () => `${1 + Math.floor(rnd() * 28)} ${any(MONTHS)}`

  interface P {
    id: string
    sex: 'M' | 'F'
    given: string
    surname: string
    line: number
    gen: number
    born: number
    famc?: string
    fams: string[]
  }
  const people: P[] = []
  const fams: { id: string; h: P; w: P; kids: P[]; year: number; line: number }[] = []
  const add = (p: Omit<P, 'id' | 'fams'>): P => {
    const full = { ...p, id: `I${people.length + 1}`, fams: [] }
    people.push(full)
    return full
  }
  const spare: { fam: (typeof fams)[number]; gen: number; line: number }[] = []

  const root = add({ sex: 'F', given: 'Clara', surname: 'Marchand', line: 0, gen: 0, born: 1991 })
  const queue = [root]
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i]
    if (c.gen >= maxGen) continue
    const trunk = i === 0 || c.gen < 4
    const keep = c.gen < 7 ? 0.95 : c.gen < 10 ? 0.72 : 0.58
    if (!trunk && rnd() > keep) continue

    // Now and then two lines meet in the same couple, as they do in real trees.
    const shared =
      c.gen > 6 && rnd() < 0.05 ? spare.find((s) => s.gen === c.gen && s.line === c.line) : undefined
    if (shared) {
      c.famc = shared.fam.id
      c.surname = shared.fam.h.surname
      shared.fam.kids.push(c)
      continue
    }
    const lineOf = (side: number) => (c.gen === 0 ? side * 2 : c.gen === 1 ? c.line + side : c.line)
    const [lf, lm] = [lineOf(0), lineOf(1)]
    const h = add({
      sex: 'M',
      given: any(LINES[lf].m),
      surname: c.sex === 'M' || c.gen === 0 ? c.surname : any(LINES[lf].s),
      line: lf,
      gen: c.gen + 1,
      born: c.born - 24 - Math.floor(rnd() * 10),
    })
    if (c.gen > 0) c.surname = h.surname
    const w = add({
      sex: 'F',
      given: any(LINES[lm].f),
      surname: any(LINES[lm].s),
      line: lm,
      gen: c.gen + 1,
      born: c.born - 21 - Math.floor(rnd() * 9),
    })
    const fam = { id: `F${fams.length + 1}`, h, w, kids: [c], year: Math.max(h.born, w.born) + 20, line: lf }
    c.famc = fam.id
    h.fams.push(fam.id)
    w.fams.push(fam.id)
    fams.push(fam)
    spare.push({ fam, gen: c.gen, line: c.line })
    if (c.gen < 9) {
      const n = Math.floor(rnd() * 4)
      for (let k = 0; k < n; k++) {
        const sex = rnd() < 0.5 ? 'M' : 'F'
        const s = add({
          sex,
          given: any(sex === 'M' ? LINES[lf].m : LINES[lf].f),
          surname: h.surname,
          line: lf,
          gen: c.gen,
          born: c.born + 2 + k * 2,
        })
        s.famc = fam.id
        fam.kids.push(s)
      }
    }
    queue.push(h, w)
  }

  const out = [
    '0 HEAD',
    '1 SOUR KinOS',
    '2 NAME KinOS sample (fictional)',
    '1 GEDC',
    '2 VERS 5.5.1',
    '2 FORM LINEAGE-LINKED',
    '1 CHAR UTF-8',
  ]
  const cite = (level: number, born: number) =>
    out.push(
      `${level} SOUR @S${born > 1850 ? 1 : 2}@`,
      `${level + 1} PAGE Entry ${1 + Math.floor(rnd() * 400)}`,
      `${level + 1} QUAY ${born > 1850 ? 3 : 2}`,
    )
  for (const p of people) {
    const places = LINES[p.line].p
    const vague = p.born < 1750 && rnd() < 0.6
    out.push(`0 @${p.id}@ INDI`, `1 NAME ${p.given} /${p.surname}/`)
    if (HEBREW[p.given] && HEBREW[p.surname]) out.push(`1 NAME ${HEBREW[p.given]} /${HEBREW[p.surname]}/`)
    out.push(
      `1 SEX ${p.sex}`,
      '1 BIRT',
      `2 DATE ${vague ? `ABT ${p.born}` : `${day()} ${p.born}`}`,
      `2 PLAC ${any(places)}`,
    )
    if (!vague) cite(2, p.born)
    if (p.sex === 'M' && rnd() < 0.6 && p.born < 1985)
      out.push(`1 OCCU ${any(TRADES)}`, `2 DATE FROM ${p.born + 22} TO ${p.born + 50}`)
    if (p.born < 1935) {
      const died = p.born + 48 + Math.floor(rnd() * 42)
      out.push(
        '1 DEAT',
        `2 DATE ${p.born < 1700 && rnd() < 0.4 ? `BEF ${died}` : `${day()} ${died}`}`,
        `2 PLAC ${any(places)}`,
      )
    }
    if (p === root || p.gen === 4)
      out.push(
        `1 NOTE This person is fictional. ${p.given} is part of the KinOS sample family,`,
        '2 CONT made to show how the tree works before you open your own file.',
      )
    if (p.famc) out.push(`1 FAMC @${p.famc}@`)
    for (const f of p.fams) out.push(`1 FAMS @${f}@`)
  }
  for (const f of fams) {
    out.push(
      `0 @${f.id}@ FAM`,
      `1 HUSB @${f.h.id}@`,
      `1 WIFE @${f.w.id}@`,
      ...f.kids.map((k) => `1 CHIL @${k.id}@`),
    )
    out.push(
      '1 MARR',
      `2 DATE ${f.year < 1700 ? `ABT ${f.year}` : `${day()} ${f.year}`}`,
      `2 PLAC ${any(LINES[f.line].p)}`,
    )
  }
  out.push(
    '0 @S1@ SOUR',
    '1 TITL Civil registration (fictional)',
    '1 AUTH Sample Registry Office',
    '0 @S2@ SOUR',
    '1 TITL Parish and community registers (fictional)',
    '0 TRLR',
  )
  return out.join('\n')
}
