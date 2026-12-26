/** ANSEL (the pre-Unicode GEDCOM encoding): accents come before the letter they modify. */
const ANSEL_COMBINING: Record<number, string> = {
  0xe0: '\u0309',
  0xe1: '\u0300',
  0xe2: '\u0301',
  0xe3: '\u0302',
  0xe4: '\u0303',
  0xe5: '\u0304',
  0xe6: '\u0306',
  0xe7: '\u0307',
  0xe8: '\u0308',
  0xe9: '\u030c',
  0xea: '\u030a',
  0xed: '\u0315',
  0xee: '\u030b',
  0xef: '\u0310',
  0xf0: '\u0327',
  0xf1: '\u0328',
  0xf2: '\u0323',
  0xf3: '\u0324',
  0xf4: '\u0325',
  0xf5: '\u0333',
  0xf6: '\u0332',
  0xf7: '\u0326',
  0xf8: '\u031c',
  0xf9: '\u032e',
}
const ANSEL_CHARS: Record<number, string> = {
  0xa1: 'Ł',
  0xa2: 'Ø',
  0xa3: 'Đ',
  0xa4: 'Þ',
  0xa5: 'Æ',
  0xa6: 'Œ',
  0xa7: 'ʹ',
  0xa8: '·',
  0xa9: '♭',
  0xaa: '®',
  0xab: '±',
  0xac: 'Ơ',
  0xad: 'Ư',
  0xae: 'ʼ',
  0xb0: 'ʻ',
  0xb1: 'ł',
  0xb2: 'ø',
  0xb3: 'đ',
  0xb4: 'þ',
  0xb5: 'æ',
  0xb6: 'œ',
  0xb7: 'ʺ',
  0xb8: 'ı',
  0xb9: '£',
  0xba: 'ð',
  0xbc: 'ơ',
  0xbd: 'ư',
  0xc0: '°',
  0xc1: 'ℓ',
  0xc2: '℗',
  0xc3: '©',
  0xc4: '♯',
  0xc5: '¿',
  0xc6: '¡',
  0xcf: 'ß',
}

function decodeAnsel(bytes: Uint8Array): string {
  const out: string[] = []
  let marks = ''
  for (const b of bytes) {
    if (ANSEL_COMBINING[b]) {
      marks += ANSEL_COMBINING[b]
      continue
    }
    out.push(b < 0x80 ? String.fromCharCode(b) : (ANSEL_CHARS[b] ?? '\ufffd'))
    if (marks) {
      out.push(marks)
      marks = ''
    }
  }
  return out.join('').normalize('NFC')
}

/**
 * Some programs (MyHeritage among them) split long values into CONC lines by bytes, which can cut a
 * Hebrew or accented letter in half. Move the second half back to the line where the letter began.
 */
function rejoinSplitLetters(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(bytes)
  const isRest = (b: number) => (b & 0xc0) === 0x80
  for (let i = 1; i < out.length; i++) {
    if ((out[i] !== 0x0a && out[i] !== 0x0d) || out[i - 1] < 0x80) continue
    let lead = i - 1
    while (lead > 0 && i - lead < 4 && isRest(out[lead])) lead--
    const size = out[lead] >= 0xf0 ? 4 : out[lead] >= 0xe0 ? 3 : out[lead] >= 0xc0 ? 2 : 1
    const missing = size - (i - lead)
    if (missing <= 0) continue
    // Between the halves: line break, level number, " CONC "
    let j = i
    while (out[j] === 0x0a || out[j] === 0x0d) j++
    while (out[j] >= 0x30 && out[j] <= 0x39) j++
    if (String.fromCharCode(...out.subarray(j, j + 6)) !== ' CONC ') continue
    j += 6
    const rest = out.slice(j, j + missing)
    if (rest.length < missing || !rest.every(isRest)) continue
    out.copyWithin(i + missing, i, j)
    out.set(rest, i)
    i = j + missing - 1
  }
  return out
}

export interface Decoded {
  text: string
  encoding: string
  guessed: boolean
}

export function decodeGedcom(buffer: ArrayBuffer): Decoded {
  const bytes = new Uint8Array(buffer)
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return { text: new TextDecoder('utf-16le').decode(bytes), encoding: 'UTF-16', guessed: false }
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return { text: new TextDecoder('utf-16be').decode(bytes), encoding: 'UTF-16', guessed: false }
  if (bytes[0] === 0x30 && bytes[1] === 0)
    return { text: new TextDecoder('utf-16le').decode(bytes), encoding: 'UTF-16', guessed: false }
  const repaired = rejoinSplitLetters(bytes)
  try {
    // Trust the bytes over the header: many programs label UTF-8 files as something else.
    return {
      text: new TextDecoder('utf-8', { fatal: true }).decode(repaired),
      encoding: 'UTF-8',
      guessed: false,
    }
  } catch {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 4000))
    const declared = head.match(/^\s*1 CHAR (.+?)\s*$/m)?.[1].toUpperCase() ?? ''
    // A few damaged letters must not turn the whole file into the wrong alphabet.
    const text = new TextDecoder('utf-8').decode(repaired)
    const damaged = text.split('\ufffd').length - 1
    const intact = text.match(/[^\p{ASCII}\ufffd]/gu)?.length ?? 0
    const marked = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
    if (marked || (/UTF-?8/.test(declared) && intact > damaged)) {
      return { text, encoding: 'UTF-8', guessed: false }
    }
    if (declared === 'ANSEL') return { text: decodeAnsel(bytes), encoding: 'ANSEL', guessed: false }
    if (/1255|HEBREW|8859-8/.test(declared))
      return { text: new TextDecoder('windows-1255').decode(bytes), encoding: 'Windows-1255', guessed: false }
    if (/1251|CYRILLIC/.test(declared))
      return { text: new TextDecoder('windows-1251').decode(bytes), encoding: 'Windows-1251', guessed: false }
    if (/1250/.test(declared))
      return { text: new TextDecoder('windows-1250').decode(bytes), encoding: 'Windows-1250', guessed: false }
    return {
      text: new TextDecoder('windows-1252').decode(bytes),
      encoding: 'Windows-1252',
      guessed: !/ANSI|1252|LATIN/.test(declared),
    }
  }
}
