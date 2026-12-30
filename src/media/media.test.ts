import { describe, expect, it } from 'vitest'
import { downloadPrompt } from '../data/prompts'
import { GedcomEditor } from '../gedcom/edit'
import { parseGedcom } from '../gedcom/parse'
import { isImage, isPdf } from './kind'
import { Library, newPath, onlyMedia } from './library'
import { openFiles, openZip } from './open'
import { writeZip } from './zip'

const file = (version = '5.5.1') =>
  [
    '0 HEAD',
    '1 GEDC',
    `2 VERS ${version}`,
    '0 @I1@ INDI',
    '1 NAME Dana /Levi/',
    '1 OBJE',
    '2 FORM jpg',
    '2 FILE https://example.com/get?id=1',
    '2 TITL At school',
    '2 _PERSONALPHOTO Y',
    '1 OBJE @M1@',
    '1 BIRT',
    '2 OBJE @M2@',
    '2 SOUR @S1@',
    '3 OBJE @M2@',
    '0 @F1@ FAM',
    '1 WIFE @I1@',
    '1 OBJE @M404@',
    '0 @S1@ SOUR',
    '1 TITL Register',
    '1 OBJE @M2@',
    '0 @M1@ OBJE',
    '1 FILE media/two%20words.png',
    '2 FORM image/png',
    '2 TITL A trip',
    '1 FILE media/second.png',
    '0 @M2@ OBJE',
    '1 FILE media/scan.pdf',
    '0 @M3@ OBJE',
    '1 FILE media/unused.jpg',
    '0 TRLR',
    '',
  ].join('\r\n')

describe('photos and documents in GEDCOM', () => {
  it('reads them from every place, as links and as records', () => {
    const t = parseGedcom(file())
    const p = t.people.get('I1')!
    expect(p.media).toEqual([
      { file: 'https://example.com/get?id=1', format: 'jpg', title: 'At school', link: 0 },
      { file: 'media/two%20words.png', format: 'image/png', title: 'A trip', link: 1 },
      { file: 'media/second.png', format: undefined, title: undefined, link: 1 },
    ])
    expect(p.photo).toBe(p.media[0])
    expect(p.birth!.media[0].file).toBe('media/scan.pdf')
    expect(p.birth!.citations[0].media[0].file).toBe('media/scan.pdf')
    expect(t.sources.get('S1')!.media).toHaveLength(1)
    expect(t.report.media).toHaveLength(5)
    expect(t.report.warnings).toMatchObject([{ examples: ['M404'] }])
    expect(t.report.notShown.map((n) => n.label)).not.toContain('Field OBJE')
  })
  it('decodes paths in GEDCOM 7 only', () => {
    expect(parseGedcom(file('7.0')).people.get('I1')!.media[1].file).toBe('media/two words.png')
  })

  const edit = (text: string, change: (e: GedcomEditor) => void) => {
    const e = new GedcomEditor(text)
    change(e)
    return e.toString()
  }
  it('adds a file, and changes no other line', () => {
    const after = edit(file(), (e) => e.addMedia({ record: 'SOUR', id: 'S1' }, 'media/a b.gif', 'x@y'))
    const added = ['1 OBJE @M4@', '0 @M4@ OBJE', '1 FILE media/a b.gif', '2 FORM gif', '2 TITL x@@y']
    const lines = after.split('\r\n')
    for (const line of added) expect(lines).toContain(line)
    expect(lines.filter((l) => !added.includes(l)).join('\r\n')).toBe(file())
    expect(parseGedcom(after).sources.get('S1')!.media[1]).toMatchObject({
      file: 'media/a b.gif',
      title: 'x@y',
    })
  })
  it('writes paths and types as GEDCOM 7 wants them', () => {
    const after = edit(file('7.0'), (e) =>
      e.addMedia({ record: 'INDI', id: 'I1', event: 0 }, 'media/סבא 1.jpg', ''),
    )
    expect(after).toContain('2 FORM image/jpeg')
    expect(after).toContain('/%D7%A1%D7%91%D7%90%201.jpg')
    expect(parseGedcom(after).people.get('I1')!.birth!.media[1].file).toBe('media/סבא 1.jpg')
  })
  it('removes a record only when nothing else uses it', () => {
    const once = edit(file(), (e) => e.removeMedia({ record: 'SOUR', id: 'S1' }, 0))
    expect(once).toContain('0 @M2@ OBJE')
    const all = edit(once, (e) => {
      e.removeMedia({ record: 'INDI', id: 'I1', event: 0, citation: 0 }, 0)
      e.removeMedia({ record: 'INDI', id: 'I1', event: 0 }, 0)
    })
    expect(all).not.toContain('@M2@')
    expect(all).toContain('0 @M1@ OBJE')
  })
  it('changes the profile photo', () => {
    const after = edit(file(), (e) => e.setProfilePhoto('I1', 1))
    const p = parseGedcom(after).people.get('I1')!
    expect(p.photo).toMatchObject({ file: 'media/two%20words.png', link: 0 })
    expect(after).not.toContain('_PERSONALPHOTO')
    const added = edit(file(), (e) =>
      e.setProfilePhoto('I1', e.addMedia({ record: 'INDI', id: 'I1' }, 'media/new.jpg', '')),
    )
    expect(parseGedcom(added).people.get('I1')!.photo!.file).toBe('media/new.jpg')
    const back = edit(after, (e) => e.setProfilePhoto('I1', 1))
    expect(parseGedcom(back).people.get('I1')!.photo!.title).toBe('At school')
  })
})

describe('finding files', () => {
  const library = new Library(
    ['media/Dana.jpg', 'media/סבתא רבתא.png', 'media/José.jpg', 'a/scan.pdf', 'b/scan.pdf', '100%.png'].map(
      (path) => ({ path, load: () => Promise.resolve(new Blob()) }),
    ),
  )
  it.each([
    ['media/Dana.jpg', 'media/Dana.jpg'],
    ['./media/dana.JPG', 'media/Dana.jpg'],
    ['C:\\Users\\me\\Pictures\\Dana.jpg', 'media/Dana.jpg'],
    ['file:///home/me/Dana.jpg', 'media/Dana.jpg'],
    ['media/%D7%A1%D7%91%D7%AA%D7%90%20%D7%A8%D7%91%D7%AA%D7%90.png', 'media/סבתא רבתא.png'],
    ['media/Jose\u0301.jpg', 'media/José.jpg'],
    ['b\\scan.pdf', 'b/scan.pdf'],
    ['100%.png', '100%.png'],
    // Two files have this name, so neither is a safe guess.
    ['c/scan.pdf', undefined],
    ['https://example.com/Dana.jpg', undefined],
  ])('%s', (named, path) => expect(library.find(named)?.path).toBe(path))

  it('gives new files safe names', () => {
    expect(newPath('../My: photo #1 @home.JPG', 'ab12')).toBe('media/My-photo-1-home-ab12.jpg')
    expect(newPath('סבא וסבתא.png', 'ab12')).toBe('media/סבא-וסבתא-ab12.png')
    expect(newPath('...', 'ab12')).toBe('media/file-ab12')
  })
  it('knows what is safe to show', () => {
    expect(isImage({ file: 'https://x.com/photo?id=1', format: 'JPG' })).toBe(true)
    expect(isPdf({ file: 'a.pdf', format: undefined })).toBe(true)
    for (const name of ['a.svg', 'a.html', 'a'])
      expect(isImage({ file: name }) || isPdf({ file: name })).toBe(false)
  })
})

describe('opening', () => {
  const bytes = (s: string) => new TextEncoder().encode(s)
  it('reads a ZIP file back, also with a folder around it', async () => {
    const [found] = openZip(
      writeZip(
        new Map([
          ['Family/tree.ged', bytes(file())],
          ['Family/media/סבא.jpg', bytes('photo')],
          ['Family/notes.txt', bytes('note')],
          ['Family/backup/tree.ged', bytes('old')],
          ['__MACOSX/Family/._tree.ged', bytes('junk')],
        ]),
      ),
    )
    expect(found.name).toBe('tree.ged')
    expect(await (await found.read()).text()).toBe(file())
    expect([...found.stored.keys()].sort()).toEqual(['media/סבא.jpg', 'notes.txt'])
    expect(await found.stored.get('media/סבא.jpg')!.blob.text()).toBe('photo')
  })
  it('offers every tree of a folder, and explains when there is none', () => {
    const f = new File([], 'x')
    expect(
      openFiles(
        new Map([
          ['b.ged', f],
          ['a.GED', f],
          ['old/c.ged', f],
        ]),
      ).map((x) => x.name),
    ).toEqual(['a.GED', 'b.ged'])
    expect(() => openFiles(new Map([['a.jpg', f]]))).toThrow(/no GEDCOM file/)
    expect(() => openZip(bytes('PK not a zip'))).toThrow(/ZIP/)
  })
  it('copies only media out of a folder', () => {
    const blob = new Blob()
    const stored = new Map(['media/a.jpg', 'scans/b.jpg', 'taxes.pdf'].map((p) => [p, { blob }]))
    expect([...onlyMedia(stored, ['scans/b.jpg']).keys()]).toEqual(['media/a.jpg', 'scans/b.jpg'])
  })
})

describe('the download prompt', () => {
  it('fits the version, and names nobody', () => {
    const prompt = downloadPrompt('tree.ged', 3)
    expect(prompt).toContain('3 online links')
    expect(prompt).toContain('such as jpg')
    expect(prompt).not.toMatch(/Dana|Levi/)
    expect(downloadPrompt('tree.ged', 1, '7.0')).toContain('image/jpeg')
  })
})
