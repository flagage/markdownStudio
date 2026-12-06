import { mkdtemp, readFile, rm } from 'node:fs/promises'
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
    const fileContents = await readFile(filePath, 'utf8')
    expect(fileContents).not.toContain(accountPassword)
    expect(fileContents).not.toContain('fred@example.test')

    await vault.lock()
    expect(() => vault.list()).toThrow('verrouillé')
    const reopenedVault = new PasswordVault(filePath)
    await expect(reopenedVault.unlock('mauvaise phrase secrète'))
      .rejects.toThrow('incorrecte')
    await reopenedVault.unlock(masterPassword)
    expect(reopenedVault.list()).toEqual([entry])

    await expect(reopenedVault.delete(entry.id)).resolves.toEqual([])
    await reopenedVault.lock()
    const finalVault = new PasswordVault(filePath)
    await finalVault.unlock(masterPassword)
    expect(finalVault.list()).toEqual([])
    await finalVault.lock()
  })
})
