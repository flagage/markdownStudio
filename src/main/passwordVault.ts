import { randomBytes, randomUUID, scrypt, createCipheriv, createDecipheriv } from 'node:crypto'
import { access, link, mkdir, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

const keyLength = 32
const saltLength = 16
const ivLength = 12
const maxVaultBytes = 20 * 1024 * 1024
const maxVaultNotes = 500
const maxVaultNoteTitleLength = 200
const maxVaultNoteContentLength = 250_000

export interface PasswordVaultEntry {
  id: string
  service: string
  username: string
  password: string
  url: string
  notes: string
}

export interface PasswordVaultNote {
  id: string
  title: string
  content: string
}

interface VaultEnvelope {
  version: 1 | 2 | 3
  salt: string
  iv: string
  tag: string
  ciphertext: string
}

interface VaultContent {
  entries: PasswordVaultEntry[]
  notes: PasswordVaultNote[]
}

interface SharedRevision extends VaultContent {
  id: string
  parents: string[]
  createdAt: string
}

export interface VaultConflictVersion {
  id: string
  createdAt: string
  entries: PasswordVaultEntry[]
  notes: PasswordVaultNote[]
}

const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i
const revisionFilePattern = /^([\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12})\.json$/i

function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, {
      N: 32768,
      r: 8,
      p: 1,
      maxmem: 128 * 1024 * 1024
    }, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validateEntry(value: unknown, allowMissingId = false): PasswordVaultEntry {
  if (!isRecord(value)) throw new Error('Les informations du compte sont invalides.')
  const { id, service, username, password, url, notes } = value
  if ((!allowMissingId && typeof id !== 'string') ||
    (id !== undefined && typeof id !== 'string') ||
    (typeof id === 'string' && !/^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(id)) ||
    typeof service !== 'string' || typeof username !== 'string' ||
    typeof password !== 'string' || typeof url !== 'string' || typeof notes !== 'string' ||
    service.trim().length === 0 || service.length > 200 ||
    username.length > 500 || password.length === 0 || password.length > 10000 ||
    url.length > 2000 || notes.length > 10000) {
    throw new Error('Les informations du compte sont invalides.')
  }
  return {
    id: typeof id === 'string' ? id : randomUUID(),
    service: service.trim(),
    username,
    password,
    url,
    notes
  }
}

function validateEntries(value: unknown): PasswordVaultEntry[] {
  if (!Array.isArray(value) || value.length > 1000) {
    throw new Error('Le contenu du coffre est invalide.')
  }
  const entries = value.map((entry) => validateEntry(entry))
  if (new Set(entries.map((entry) => entry.id)).size !== entries.length) {
    throw new Error('Le contenu du coffre est invalide.')
  }
  return entries
}

function validateNote(value: unknown, allowMissingId = false): PasswordVaultNote {
  if (!isRecord(value)) throw new Error('Les informations de la note sont invalides.')
  const { id, title, content } = value
  if ((!allowMissingId && typeof id !== 'string') ||
    (id !== undefined && typeof id !== 'string') ||
    (typeof id === 'string' && !/^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(id)) ||
    typeof title !== 'string' || typeof content !== 'string' ||
    title.trim().length === 0 || title.length > maxVaultNoteTitleLength ||
    content.length > maxVaultNoteContentLength) {
    throw new Error('Les informations de la note sont invalides.')
  }
  return {
    id: typeof id === 'string' ? id : randomUUID(),
    title: title.trim(),
    content
  }
}

function validateNotes(value: unknown): PasswordVaultNote[] {
  if (!Array.isArray(value) || value.length > maxVaultNotes) {
    throw new Error('Le contenu des notes du coffre est invalide.')
  }
  const notes = value.map((note) => validateNote(note))
  if (new Set(notes.map((note) => note.id)).size !== notes.length) {
    throw new Error('Le contenu des notes du coffre est invalide.')
  }
  return notes
}

function validateVaultContent(value: unknown): VaultContent {
  if (!isRecord(value)) throw new Error('Le contenu du coffre est invalide.')
  return {
    entries: validateEntries(value.entries),
    notes: validateNotes(value.notes)
  }
}

function parseEnvelope(value: unknown): VaultEnvelope {
  if (!isRecord(value) || (value.version !== 1 && value.version !== 2 && value.version !== 3) ||
    typeof value.salt !== 'string' || typeof value.iv !== 'string' ||
    typeof value.tag !== 'string' || typeof value.ciphertext !== 'string') {
    throw new Error('Le fichier du coffre est invalide.')
  }
  const envelope = value as unknown as VaultEnvelope
  const salt = Buffer.from(envelope.salt, 'base64')
  const iv = Buffer.from(envelope.iv, 'base64')
  const tag = Buffer.from(envelope.tag, 'base64')
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64')
  if (salt.length !== saltLength || iv.length !== ivLength || tag.length !== 16 ||
    ciphertext.length > maxVaultBytes) {
    throw new Error('Le fichier du coffre est invalide.')
  }
  return envelope
}

export class PasswordVault {
  private key: Buffer | null = null
  private salt: Buffer | null = null
  private entries: PasswordVaultEntry[] | null = null
  private notes: PasswordVaultNote[] | null = null
  private writeQueue: Promise<void> = Promise.resolve()
  private revision: string | null = null

  constructor(private readonly filePath: string, private readonly shared = false) { }

  location(): { shared: boolean; path: string } {
    return { shared: this.shared, path: this.filePath }
  }

  async status(): Promise<{ initialized: boolean }> {
    if (this.shared) {
      const files = await readdir(this.filePath)
      if (!files.some((file) => revisionFilePattern.test(file))) {
        throw new Error('Le coffre partagé est vide ou pas encore synchronisé.')
      }
      return { initialized: true }
    }
    try {
      await access(this.filePath)
      return { initialized: true }
    } catch (reason) {
      if (isRecord(reason) && reason.code === 'ENOENT') return { initialized: false }
      throw reason
    }
  }

  async initialize(password: string): Promise<void> {
    if (this.shared) throw new Error('Utilise un coffre existant pour créer une copie partagée.')
    this.validateMasterPassword(password)
    if ((await this.status()).initialized) {
      throw new Error('Un coffre existe déjà sur cet appareil.')
    }

    const salt = randomBytes(saltLength)
    const key = await deriveKey(password, salt)
    this.key = key
    this.salt = salt
    this.entries = []
    this.notes = []
    try {
      await this.persist()
    } catch (reason) {
      await this.lock()
      throw reason
    }
  }

  async reset(password: string): Promise<void> {
    if (this.shared) throw new Error('La réinitialisation d’un coffre partagé doit créer un coffre local.')
    this.validateMasterPassword(password)
    await this.lock()
    await rm(this.filePath, { force: true })
    await this.initialize(password)
  }

  async unlock(password: string): Promise<void> {
    if (typeof password !== 'string' || password.length === 0) {
      throw new Error('Saisis la phrase secrète du coffre.')
    }
    await this.lock()
    if (this.shared) {
      await this.unlockShared(password)
      return
    }
    const contents = await readFile(this.filePath)
    if (contents.length > maxVaultBytes) throw new Error('Le fichier du coffre est trop volumineux.')
    const envelope = parseEnvelope(JSON.parse(contents.toString('utf8')) as unknown)
    const salt = Buffer.from(envelope.salt, 'base64')
    const key = await deriveKey(password, salt)
    let plaintext: Buffer | null = null
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'))
      decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'))
      plaintext = Buffer.concat([
        decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
        decipher.final()
      ])
      const payload = JSON.parse(plaintext.toString('utf8')) as unknown
      const content = envelope.version === 1
        ? { entries: validateEntries(payload), notes: [] }
        : validateVaultContent(payload)
      plaintext.fill(0)
      plaintext = null
      this.key = key
      this.salt = salt
      this.entries = content.entries
      this.notes = content.notes
    } catch {
      plaintext?.fill(0)
      key.fill(0)
      throw new Error('Phrase secrète incorrecte ou fichier du coffre endommagé.')
    }
  }

  async lock(): Promise<void> {
    await this.writeQueue
    this.key?.fill(0)
    this.key = null
    this.salt = null
    this.entries = null
    this.notes = null
    this.revision = null
  }

  list(): PasswordVaultEntry[] {
    return this.requireEntries().map((entry) => ({ ...entry }))
  }

  listNotes(): PasswordVaultNote[] {
    return this.requireNotes().map((note) => ({ ...note }))
  }

  async copyToSharedDirectory(directory: string): Promise<void> {
    return this.enqueue(async () => {
      const key = this.key
      const salt = this.salt
      const entries = this.requireEntries()
      const notes = this.requireNotes()
      if (!key || !salt) throw new Error('Le coffre est verrouillé.')
      try {
        await mkdir(directory)
      } catch (reason) {
        if (isRecord(reason) && reason.code === 'EEXIST') {
          throw new Error('Un dossier Plumelier-coffre existe déjà ici. Choisis un autre dossier ou ouvre le coffre partagé existant.')
        }
        throw reason
      }
      const target = new PasswordVault(directory, true)
      target.key = Buffer.from(key)
      target.salt = Buffer.from(salt)
      target.entries = entries.map((entry) => ({ ...entry }))
      target.notes = notes.map((note) => ({ ...note }))
      try {
        await target.writeSharedRevision([])
      } finally {
        await target.lock()
      }
    })
  }

  async conflictVersions(): Promise<VaultConflictVersion[]> {
    if (!this.shared || !this.key || !this.salt) return []
    const revisions = await this.readSharedRevisions(this.key, this.salt)
    const heads = this.sharedHeads(revisions)
    if (heads.length < 2) return []
    return heads.map((revision) => ({
      id: revision.id,
      createdAt: revision.createdAt,
      entries: revision.entries,
      notes: revision.notes
    }))
  }

  async history(): Promise<VaultConflictVersion[]> {
    this.requireEntries()
    this.requireNotes()
    if (!this.shared || !this.key || !this.salt) throw new Error('Ce coffre n’a pas d’historique partagé.')
    return (await this.readSharedRevisions(this.key, this.salt))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(({ id, createdAt, entries, notes }) => ({
        id, createdAt, entries, notes
      }))
  }

  async resolveConflict(id: string, expectedIds: string[]): Promise<void> {
    return this.enqueue(async () => {
      if (!this.shared || !this.key || !this.salt) throw new Error('Le coffre est verrouillé.')
      if (!Array.isArray(expectedIds) || typeof id !== 'string' ||
        !expectedIds.every((item) => typeof item === 'string')) {
        throw new Error('La version sélectionnée est invalide.')
      }
      const revisions = await this.readSharedRevisions(this.key, this.salt)
      const heads = this.sharedHeads(revisions)
      const ids = heads.map((head) => head.id).sort()
      if (heads.length < 2 || ids.join(',') !== [...expectedIds].sort().join(',')) {
        throw new Error('Les versions ont changé. Verrouille et rouvre le coffre pour recommencer.')
      }
      const selected = heads.find((head) => head.id === id)
      if (!selected) throw new Error('La version sélectionnée est introuvable.')
      const previousEntries = this.entries
      const previousNotes = this.notes
      this.entries = selected.entries
      this.notes = selected.notes
      try {
        await this.writeSharedRevision(ids)
      } catch (reason) {
        this.entries = previousEntries
        this.notes = previousNotes
        throw reason
      }
    })
  }

  async save(value: unknown): Promise<PasswordVaultEntry[]> {
    const nextEntry = validateEntry(value, true)
    return this.enqueue(async () => {
      const current = this.requireEntries()
      const index = current.findIndex((entry) => entry.id === nextEntry.id)
      const next = index === -1
        ? [...current, nextEntry]
        : current.map((entry, entryIndex) => entryIndex === index ? nextEntry : entry)
      if (next.length > 1000) throw new Error('Le coffre ne peut pas contenir plus de 1 000 comptes.')
      this.entries = next
      try {
        await this.persist()
      } catch (reason) {
        this.entries = current
        throw reason
      }
      return this.list()
    })
  }

  async delete(id: unknown): Promise<PasswordVaultEntry[]> {
    if (typeof id !== 'string') throw new Error('Le compte demandé est invalide.')
    return this.enqueue(async () => {
      const current = this.requireEntries()
      if (!current.some((entry) => entry.id === id)) {
        throw new Error('Le compte demandé n’existe plus.')
      }
      this.entries = current.filter((entry) => entry.id !== id)
      try {
        await this.persist()
      } catch (reason) {
        this.entries = current
        throw reason
      }
      return this.list()
    })
  }

  async saveNote(value: unknown): Promise<PasswordVaultNote[]> {
    const nextNote = validateNote(value, true)
    return this.enqueue(async () => {
      const current = this.requireNotes()
      const index = current.findIndex((note) => note.id === nextNote.id)
      const next = index === -1
        ? [...current, nextNote]
        : current.map((note, noteIndex) => noteIndex === index ? nextNote : note)
      if (next.length > maxVaultNotes) {
        throw new Error(`Le coffre ne peut pas contenir plus de ${maxVaultNotes} notes.`)
      }
      this.notes = next
      try {
        await this.persist()
      } catch (reason) {
        this.notes = current
        throw reason
      }
      return this.listNotes()
    })
  }

  async deleteNote(id: unknown): Promise<PasswordVaultNote[]> {
    if (typeof id !== 'string') throw new Error('La note demandée est invalide.')
    return this.enqueue(async () => {
      const current = this.requireNotes()
      if (!current.some((note) => note.id === id)) {
        throw new Error('La note demandée n’existe plus.')
      }
      this.notes = current.filter((note) => note.id !== id)
      try {
        await this.persist()
      } catch (reason) {
        this.notes = current
        throw reason
      }
      return this.listNotes()
    })
  }

  private validateMasterPassword(password: string): void {
    if (typeof password !== 'string' || password.length < 12 || password.length > 1024) {
      throw new Error('La phrase secrète doit contenir entre 12 et 1 024 caractères.')
    }
  }

  private requireEntries(): PasswordVaultEntry[] {
    if (!this.key || !this.entries) throw new Error('Le coffre est verrouillé.')
    return this.entries
  }

  private requireNotes(): PasswordVaultNote[] {
    if (!this.key || !this.notes) throw new Error('Le coffre est verrouillé.')
    return this.notes
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.writeQueue.then(operation)
    this.writeQueue = result.then(() => undefined, () => undefined)
    return result
  }

  private async unlockShared(password: string): Promise<void> {
    const files = (await readdir(this.filePath)).filter((file) => revisionFilePattern.test(file)).sort()
    if (files.length === 0) throw new Error('Le coffre partagé est vide ou pas encore synchronisé.')
    const first = await this.readSharedEnvelope(files[0])
    const salt = Buffer.from(first.salt, 'base64')
    const key = await deriveKey(password, salt)
    try {
      const revisions = await this.readSharedRevisions(key, salt)
      const heads = this.sharedHeads(revisions)
      this.key = key
      this.salt = salt
      if (heads.length === 1) {
        this.entries = heads[0].entries
        this.notes = heads[0].notes
        this.revision = heads[0].id
      }
    } catch (reason) {
      key.fill(0)
      throw reason
    }
  }

  private async readSharedEnvelope(file: string): Promise<VaultEnvelope> {
    const bytes = await readFile(path.join(this.filePath, file))
    if (bytes.length > maxVaultBytes) throw new Error('Une version du coffre est trop volumineuse.')
    const envelope = parseEnvelope(JSON.parse(bytes.toString('utf8')) as unknown)
    if (envelope.version !== 3) throw new Error('Une version du coffre partagé est invalide.')
    return envelope
  }

  private async readSharedRevisions(key: Buffer, salt: Buffer): Promise<SharedRevision[]> {
    const names = await readdir(this.filePath)
    if (names.some((file) => file.toLowerCase().endsWith('.json') && !revisionFilePattern.test(file))) {
      throw new Error('Un fichier de conflit est présent dans le coffre. Résous-le dans ton logiciel de synchronisation.')
    }
    const files = names.filter((file) => revisionFilePattern.test(file)).sort()
    if (files.length === 0) throw new Error('Le coffre partagé est vide ou pas encore synchronisé.')
    const revisions: SharedRevision[] = []
    for (const file of files) {
      const envelope = await this.readSharedEnvelope(file)
      if (!Buffer.from(envelope.salt, 'base64').equals(salt)) {
        throw new Error('Les versions du coffre ne correspondent pas.')
      }
      let plaintext: Buffer | null = null
      let payload: unknown
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'))
        decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'))
        plaintext = Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64')), decipher.final()])
        payload = JSON.parse(plaintext.toString('utf8')) as unknown
      } catch {
        throw new Error('Phrase secrète incorrecte ou version du coffre endommagée.')
      } finally {
        plaintext?.fill(0)
      }
      if (!isRecord(payload) || typeof payload.id !== 'string' ||
        payload.id !== file.slice(0, -5) || !uuidPattern.test(payload.id) ||
        typeof payload.createdAt !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(payload.createdAt) ||
        !Number.isFinite(Date.parse(payload.createdAt)) ||
        !Array.isArray(payload.parents) ||
        !payload.parents.every((parent) => typeof parent === 'string' && uuidPattern.test(parent)) ||
        new Set(payload.parents).size !== payload.parents.length) {
        throw new Error('Une version du coffre partagé est invalide.')
      }
      revisions.push({ ...validateVaultContent(payload), id: payload.id, parents: payload.parents, createdAt: payload.createdAt })
    }
    const ids = new Set(revisions.map((revision) => revision.id))
    if (revisions.filter((revision) => revision.parents.length === 0).length !== 1 ||
      revisions.some((revision) => revision.parents.some((parent) => !ids.has(parent)))) {
      throw new Error('Historique incomplet : attends la fin de la synchronisation du coffre.')
    }
    const remaining = new Map(revisions.map((revision) => [revision.id, revision]))
    const visited = new Set<string>()
    while (remaining.size > 0) {
      let advanced = false
      for (const revision of remaining.values()) {
        if (revision.parents.every((parent) => visited.has(parent))) {
          visited.add(revision.id)
          remaining.delete(revision.id)
          advanced = true
        }
      }
      if (!advanced) throw new Error('L’historique du coffre partagé est invalide.')
    }
    return revisions
  }

  private sharedHeads(revisions: SharedRevision[]): SharedRevision[] {
    const parents = new Set(revisions.flatMap((revision) => revision.parents))
    return revisions.filter((revision) => !parents.has(revision.id))
  }

  private async writeSharedRevision(parents: string[]): Promise<void> {
    const key = this.key
    const salt = this.salt
    if (!key || !salt || !this.entries || !this.notes) throw new Error('Le coffre est verrouillé.')
    const id = randomUUID()
    const iv = randomBytes(ivLength)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify({ id, parents, createdAt: new Date().toISOString(), entries: this.entries, notes: this.notes }), 'utf8'),
      cipher.final()
    ])
    const envelope: VaultEnvelope = {
      version: 3,
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      ciphertext: ciphertext.toString('base64')
    }
    const serialized = JSON.stringify(envelope)
    if (Buffer.byteLength(serialized, 'utf8') > maxVaultBytes) {
      throw new Error('Le coffre dépasse la taille maximale autorisée.')
    }
    const temporaryPath = path.join(this.filePath, `.${id}.tmp`)
    const finalPath = path.join(this.filePath, `${id}.json`)
    try {
      await writeFile(temporaryPath, serialized, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
      await link(temporaryPath, finalPath)
      this.revision = id
    } finally {
      await unlink(temporaryPath).catch((reason: unknown) => {
        if (!isRecord(reason) || reason.code !== 'ENOENT') console.error('Nettoyage du coffre impossible :', reason)
      })
    }
  }

  private async persist(): Promise<void> {
    const key = this.key
    const salt = this.salt
    const entries = this.entries
    const notes = this.notes
    if (!key || !salt || !entries || !notes) throw new Error('Le coffre est verrouillé.')
    if (this.shared) {
      const heads = this.sharedHeads(await this.readSharedRevisions(key, salt))
      if (heads.length !== 1 || heads[0].id !== this.revision) {
        throw new Error('Le coffre partagé a changé ou présente un conflit. Conserve ton brouillon avant de verrouiller et rouvrir le coffre après synchronisation.')
      }
      await this.writeSharedRevision([heads[0].id])
      return
    }
    const iv = randomBytes(ivLength)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify({ entries, notes }), 'utf8'),
      cipher.final()
    ])
    const envelope: VaultEnvelope = {
      version: 2,
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      ciphertext: ciphertext.toString('base64')
    }
    const serializedEnvelope = JSON.stringify(envelope)
    if (Buffer.byteLength(serializedEnvelope, 'utf8') > maxVaultBytes) {
      throw new Error('Le coffre dépasse la taille maximale autorisée.')
    }
    const temporaryPath = `${this.filePath}.${randomUUID()}.tmp`
    await mkdir(path.dirname(this.filePath), { recursive: true })
    try {
      await writeFile(temporaryPath, serializedEnvelope, { encoding: 'utf8', mode: 0o600 })
      await rename(temporaryPath, this.filePath)
    } catch (reason) {
      await unlink(temporaryPath).catch(() => { })
      throw reason
    }
  }
}
