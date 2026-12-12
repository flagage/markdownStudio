import { createCipheriv, randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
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
})
