import { createCipheriv, randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { copyFile, cp, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PasswordVault } from './passwordVault'

describe('PasswordVault', () => {
  let directory: string

  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true })
  })

  it('replaces a forgotten local vault with an empty vault using a new phrase', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'plumelier-vault-reset-'))
    const filePath = path.join(directory, 'vault.json')
    const vault = new PasswordVault(filePath)
    await vault.initialize('ancienne phrase secrète')
    await vault.save({
      service: 'Compte ancien',
      username: 'ancien@example.test',
      password: 'ancien-secret',
      url: '',
      notes: ''
    })

    await vault.reset('nouvelle phrase secrète')
    expect(vault.list()).toEqual([])
    await vault.lock()

    const reopened = new PasswordVault(filePath)
    await expect(reopened.unlock('ancienne phrase secrète')).rejects.toThrow('incorrecte')
    await reopened.unlock('nouvelle phrase secrète')
    expect(reopened.list()).toEqual([])
    expect(reopened.listNotes()).toEqual([])
  })

  it('encrypts credentials, rejects a wrong master phrase, and persists changes', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'plumelier-vault-'))
    const filePath = path.join(directory, 'vault.json')
    const vault = new PasswordVault(filePath)
    const masterPassword = 'un long secret maître'
    const accountPassword = 'secret-account-273!'
    const secretMarkdown = '# Note secrète\nCode de récupération : 8492-6110'

    await expect(vault.initialize('too short')).rejects.toThrow('12')
    await expect(vault.status()).resolves.toEqual({ initialized: false })
    await vault.initialize(masterPassword)

    const [entry] = await vault.save({
      service: 'Courriel',
      username: 'fred@example.test',
      password: accountPassword,
      url: 'https://example.test',
      notes: 'Compte principal'
    })
    const [secretNote] = await vault.saveNote({
      title: 'Récupération',
      content: secretMarkdown
    })
    const fileContents = await readFile(filePath, 'utf8')
    expect(fileContents).not.toContain(accountPassword)
    expect(fileContents).not.toContain('fred@example.test')
    expect(fileContents).not.toContain('Récupération')
    expect(fileContents).not.toContain(secretMarkdown)
    expect(JSON.parse(fileContents).version).toBe(2)

    await vault.lock()
    expect(() => vault.list()).toThrow('verrouillé')
    expect(() => vault.listNotes()).toThrow('verrouillé')
    const reopenedVault = new PasswordVault(filePath)
    await expect(reopenedVault.unlock('mauvaise phrase secrète'))
      .rejects.toThrow('incorrecte')
    await reopenedVault.unlock(masterPassword)
    expect(reopenedVault.list()).toEqual([entry])
    expect(reopenedVault.listNotes()).toEqual([secretNote])

    await expect(reopenedVault.delete(entry.id)).resolves.toEqual([])
    await expect(reopenedVault.deleteNote(secretNote.id)).resolves.toEqual([])
    await reopenedVault.lock()
    const finalVault = new PasswordVault(filePath)
    await finalVault.unlock(masterPassword)
    expect(finalVault.list()).toEqual([])
    await finalVault.lock()
  })

  it('migrates an existing version 1 vault without losing passwords', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'plumelier-vault-v1-'))
    const filePath = path.join(directory, 'vault.json')
    const masterPassword = 'un long secret maître'
    const salt = randomBytes(16)
    const iv = randomBytes(12)
    const legacyEntry = {
      id: randomUUID(),
      service: 'Ancien compte',
      username: 'ancien@example.test',
      password: 'mot-de-passe-v1',
      url: '',
      notes: ''
    }
    const key = scryptSync(masterPassword, salt, 32, {
      N: 32768,
      r: 8,
      p: 1,
      maxmem: 128 * 1024 * 1024
    })
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify([legacyEntry]), 'utf8'),
      cipher.final()
    ])
    await writeFile(filePath, JSON.stringify({
      version: 1,
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      ciphertext: ciphertext.toString('base64')
    }), { mode: 0o600 })

    const vault = new PasswordVault(filePath)
    await vault.unlock(masterPassword)
    expect(vault.list()).toEqual([legacyEntry])
    expect(vault.listNotes()).toEqual([])
    await vault.saveNote({ title: 'Nouvelle note', content: '# Privé' })
    expect(JSON.parse(await readFile(filePath, 'utf8')).version).toBe(2)
    await vault.lock()

    const migratedVault = new PasswordVault(filePath)
    await migratedVault.unlock(masterPassword)
    expect(migratedVault.list()).toEqual([legacyEntry])
    expect(migratedVault.listNotes()).toMatchObject([{ title: 'Nouvelle note', content: '# Privé' }])
    await migratedVault.lock()
  })

  it('creates an encrypted shared copy and prevents overwriting a newer visible version', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'plumelier-shared-'))
    const localPath = path.join(directory, 'local.json')
    const sharedPath = path.join(directory, 'shared')
    const local = new PasswordVault(localPath)
    const password = 'une longue phrase secrète'
    await local.initialize(password)
    await local.save({ service: 'Local', username: '', password: 'mot-de-passe-secret', url: '', notes: '' })
    await local.saveNote({ title: 'Confidentiel', content: 'une note privée' })
    await local.copyToSharedDirectory(sharedPath)
    await expect(local.copyToSharedDirectory(sharedPath)).rejects.toThrow()

    const a = new PasswordVault(sharedPath, true)
    const b = new PasswordVault(sharedPath, true)
    await expect(a.unlock('mauvaise phrase')).rejects.toThrow('incorrecte')
    await a.unlock(password)
    await b.unlock(password)
    expect(a.list()[0].service).toBe('Local')
    expect(a.listNotes()[0].content).toBe('une note privée')
    await a.save({ service: 'Machine A', username: '', password: 'secret-a', url: '', notes: '' })
    await expect(b.save({ service: 'Machine B', username: '', password: 'secret-b', url: '', notes: '' }))
      .rejects.toThrow('a changé')
    expect(b.list().map((entry) => entry.service)).toEqual(['Local'])
    expect(local.list().map((entry) => entry.service)).toEqual(['Local'])
    for (const file of await readdir(sharedPath)) {
      const contents = await readFile(path.join(sharedPath, file), 'utf8')
      expect(contents).not.toContain('mot-de-passe-secret')
      expect(contents).not.toContain('une note privée')
    }
    await Promise.all([a.lock(), b.lock(), local.lock()])
  })

  it('retains offline versions and resolves a conflict without deleting either version', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'plumelier-conflict-'))
    const local = new PasswordVault(path.join(directory, 'local.json'))
    const sharedA = path.join(directory, 'machine-a')
    const sharedB = path.join(directory, 'machine-b')
    const password = 'une longue phrase secrète'
    await local.initialize(password)
    await local.copyToSharedDirectory(sharedA)
    await cp(sharedA, sharedB, { recursive: true })
    const a = new PasswordVault(sharedA, true)
    const b = new PasswordVault(sharedB, true)
    await a.unlock(password)
    await b.unlock(password)
    await a.save({ service: 'Machine A', username: '', password: 'secret-a', url: '', notes: '' })
    await b.save({ service: 'Machine B', username: '', password: 'secret-b', url: '', notes: '' })
    const filesA = await readdir(sharedA)
    for (const file of await readdir(sharedB)) {
      if (!filesA.includes(file)) await copyFile(path.join(sharedB, file), path.join(sharedA, file))
    }
    await expect(a.saveNote({ title: 'Note', content: 'texte' })).rejects.toThrow('conflit')
    await a.lock()
    await a.unlock(password)
    const conflicts = await a.conflictVersions()
    expect(conflicts).toHaveLength(2)
    expect(conflicts.map((item) => item.entries[0].service).sort()).toEqual(['Machine A', 'Machine B'])
    const chosen = conflicts.find((item) => item.entries[0].service === 'Machine B')!
    await expect(a.resolveConflict(chosen.id, [chosen.id])).rejects.toThrow('versions ont changé')
    await a.resolveConflict(chosen.id, conflicts.map((item) => item.id))
    expect(a.list()[0].service).toBe('Machine B')
    expect(await a.conflictVersions()).toEqual([])
    expect((await a.history()).flatMap((version) => version.entries.map((entry) => entry.service)))
      .toEqual(expect.arrayContaining(['Machine A', 'Machine B']))
    expect(await readdir(sharedA)).toHaveLength(4)
    await a.lock()
    await expect(a.history()).rejects.toThrow('verrouillé')
    await a.unlock(password)
    expect(a.list()[0].service).toBe('Machine B')
    const filesB = await readdir(sharedB)
    for (const file of await readdir(sharedA)) {
      if (!filesB.includes(file)) await copyFile(path.join(sharedA, file), path.join(sharedB, file))
    }
    await b.lock()
    await b.unlock(password)
    expect(await b.conflictVersions()).toEqual([])
    expect(b.list()[0].service).toBe('Machine B')
    await Promise.all([a.lock(), b.lock(), local.lock()])
  })

  it('rejects missing ancestors instead of using an incomplete synchronized history', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'plumelier-incomplete-'))
    const local = new PasswordVault(path.join(directory, 'local.json'))
    const sharedPath = path.join(directory, 'shared')
    const password = 'une longue phrase secrète'
    await local.initialize(password)
    await local.copyToSharedDirectory(sharedPath)
    const shared = new PasswordVault(sharedPath, true)
    await shared.unlock(password)
    const [root] = await readdir(sharedPath)
    await shared.save({ service: 'A', username: '', password: 'secret', url: '', notes: '' })
    await shared.lock()
    await rm(path.join(sharedPath, root))
    await expect(shared.unlock(password)).rejects.toThrow('incomplet')
    await local.lock()
  })

  it('refuses to proceed when the synchronization provider leaves a conflict file', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'plumelier-provider-conflict-'))
    const local = new PasswordVault(path.join(directory, 'local.json'))
    const sharedPath = path.join(directory, 'shared')
    const password = 'une longue phrase secrète'
    await local.initialize(password)
    await local.copyToSharedDirectory(sharedPath)
    const [file] = await readdir(sharedPath)
    await copyFile(path.join(sharedPath, file), path.join(sharedPath, 'copie en conflit.json'))
    const shared = new PasswordVault(sharedPath, true)
    await expect(shared.unlock(password)).rejects.toThrow('fichier de conflit')
    await local.lock()
  })
})
