import { randomBytes, randomUUID, scrypt, createCipheriv, createDecipheriv } from 'node:crypto'
import { access, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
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
  version: 1 | 2
  salt: string
  iv: string
  tag: string
  ciphertext: string
}

interface VaultContent {
  entries: PasswordVaultEntry[]
  notes: PasswordVaultNote[]
}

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
  if (!isRecord(value) || (value.version !== 1 && value.version !== 2) ||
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

  constructor(private readonly filePath: string) { }

  async status(): Promise<{ initialized: boolean }> {
    try {
      await access(this.filePath)
      return { initialized: true }
    } catch (reason) {
      if (isRecord(reason) && reason.code === 'ENOENT') return { initialized: false }
      throw reason
    }
  }

  async initialize(password: string): Promise<void> {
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

  async unlock(password: string): Promise<void> {
    if (typeof password !== 'string' || password.length === 0) {
      throw new Error('Saisis la phrase secrète du coffre.')
    }
    await this.lock()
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
  }

  list(): PasswordVaultEntry[] {
    return this.requireEntries().map((entry) => ({ ...entry }))
  }

  listNotes(): PasswordVaultNote[] {
    return this.requireNotes().map((note) => ({ ...note }))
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

  private async persist(): Promise<void> {
    const key = this.key
    const salt = this.salt
    const entries = this.entries
    const notes = this.notes
    if (!key || !salt || !entries || !notes) throw new Error('Le coffre est verrouillé.')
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
