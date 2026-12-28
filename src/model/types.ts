export type Sex = 'M' | 'F' | 'U'

/** A date as written in the file, plus the range it can cover. Never more precise than the source. */
export interface FuzzyDate {
  raw: string
  /** Display text, e.g. "c. 1835" */
  text: string
  /** Sortable days as yyyymmdd; missing when the date could not be understood */
  from?: number
  to?: number
  kind: 'exact' | 'about' | 'before' | 'after' | 'between' | 'period' | 'unparsed'
}

/** A photo or document. The file itself is beside the GEDCOM file, or online. */
export interface Media {
  /** A path from the folder of the GEDCOM file, or a link */
  file: string
  title?: string
  /** As the file states it: "jpg" or "image/jpeg" */
  format?: string
  /** Position among the OBJE lines of whatever it belongs to. One line can hold several files. */
  link: number
}

export interface Citation {
  sourceId?: string
  /** Text given directly on the citation when there is no source record */
  title?: string
  page?: string
  text?: string
  /** GEDCOM QUAY: 0 unreliable, 1 questionable, 2 secondary, 3 primary */
  quality?: 0 | 1 | 2 | 3
  media: Media[]
}

export interface LifeEvent {
  type: string
  label: string
  detail?: string
  date?: FuzzyDate
  place?: string
  notes: string[]
  citations: Citation[]
  media: Media[]
}

export interface PersonName {
  full: string
  given: string
  surname: string
  nickname?: string
  /** Set on other names whose role is known */
  kind?: 'birth' | 'married' | 'former'
  /** Not in the file: a married name taken from the husband */
  inferred?: boolean
}

export interface ParentLink {
  familyId: string
  /** birth, adopted, foster, sealing... Absent when the file does not say */
  pedigree?: string
}

export interface Person {
  id: string
  /** The name to show: the married name when there is one */
  name: PersonName
  otherNames: PersonName[]
  sex: Sex
  events: LifeEvent[]
  parentLinks: ParentLink[]
  spouseFamilyIds: string[]
  notes: string[]
  citations: Citation[]
  media: Media[]
  /** The profile photo */
  photo?: Media
  birth?: LifeEvent
  death?: LifeEvent
  isDeceased: boolean
}

export interface Family {
  id: string
  husbandId?: string
  wifeId?: string
  childIds: string[]
  events: LifeEvent[]
  notes: string[]
  citations: Citation[]
  media: Media[]
}

export interface Source {
  id: string
  title: string
  author?: string
  publication?: string
  repository?: string
  text?: string
  notes: string[]
  media: Media[]
}

export interface ImportReport {
  version?: string
  software?: string
  encoding: string
  people: number
  families: number
  events: number
  places: number
  sources: number
  /** Every photo and document the file names, once each */
  media: string[]
  /** Things in the file that this version does not show, with counts */
  notShown: { label: string; count: number }[]
  warnings: { label: string; count: number; examples: string[] }[]
}

export interface FamilyTree {
  people: Map<string, Person>
  families: Map<string, Family>
  sources: Map<string, Source>
  report: ImportReport
}
