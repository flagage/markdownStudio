// @vitest-environment jsdom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PasswordVault from './PasswordVault'

describe('shared password vault', () => {
  let container: HTMLDivElement
  let root: Root
  const api = {
    passwordVaultStatus: vi.fn(),
    passwordVaultOpenShared: vi.fn(),
    passwordVaultShareCopy: vi.fn(),
    passwordVaultUseLocal: vi.fn(),
    passwordVaultUnlock: vi.fn(),
    passwordVaultInitialize: vi.fn(),
    passwordVaultReset: vi.fn(),
    passwordVaultLock: vi.fn(),
    passwordVaultList: vi.fn(),
    passwordVaultListNotes: vi.fn(),
    passwordVaultSave: vi.fn(),
    passwordVaultSaveNote: vi.fn(),
    passwordVaultDeleteNote: vi.fn(),
    passwordVaultConflicts: vi.fn(),
    passwordVaultHistory: vi.fn(),
    passwordVaultResolveConflict: vi.fn()
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('confirm', vi.fn(() => true))
    Object.defineProperty(window, 'workspace', { configurable: true, value: api })
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    api.passwordVaultStatus.mockResolvedValue({ initialized: true, shared: false, path: '/local' })
    api.passwordVaultList.mockResolvedValue([])
    api.passwordVaultListNotes.mockResolvedValue([])
    api.passwordVaultSaveNote.mockResolvedValue([])
    api.passwordVaultConflicts.mockResolvedValue([])
    api.passwordVaultUnlock.mockResolvedValue(undefined)
    api.passwordVaultReset.mockResolvedValue(undefined)
    api.passwordVaultLock.mockResolvedValue(undefined)
    api.passwordVaultResolveConflict.mockResolvedValue(undefined)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    Reflect.deleteProperty(window, 'workspace')
    vi.resetAllMocks()
    vi.unstubAllGlobals()
  })

  function button(text: string): HTMLButtonElement {
    const result = Array.from(container.querySelectorAll('button'))
      .find((candidate) => candidate.textContent?.trim() === text)
    if (!result) throw new Error(`Bouton introuvable : ${text}`)
    return result
  }

  async function click(element: HTMLElement) {
    await act(async () => { element.click() })
  }

  async function unlock() {
    const input = container.querySelector<HTMLInputElement>('#vault-master-password')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'une phrase secrète')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      input.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
  }

  it('creates an untitled Markdown note without requiring a filename', async () => {
    await act(async () => root.render(<PasswordVault />))
    await unlock()
    await click(button('Notes secrètes 0'))
    await click(button('Nouvelle note .md'))
    const content = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Contenu Markdown de la note secrète"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(content, '# Secret')
      content.dispatchEvent(new Event('input', { bubbles: true }))
    })
    api.passwordVaultSaveNote.mockImplementation(async (note) => [note])
    await act(async () => {
      container.querySelector<HTMLFormElement>('.vault-note-form')!.dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true })
      )
    })
    expect(api.passwordVaultSaveNote).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Sans titre',
      content: '# Secret'
    }))
  })

  it('recreates an empty local vault with a new master phrase', async () => {
    await act(async () => root.render(<PasswordVault />))
    await click(button('Réinitialiser le coffre'))
    expect(container.textContent).toContain('Réinitialiser le coffre')
    const inputs = container.querySelectorAll<HTMLInputElement>('#vault-master-password, #vault-master-password-confirm')
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(inputs[0], 'une nouvelle phrase secrète')
      inputs[0].dispatchEvent(new Event('input', { bubbles: true }))
      setter?.call(inputs[1], 'une nouvelle phrase secrète')
      inputs[1].dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      container.querySelector<HTMLFormElement>('.vault-form')!.dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true })
      )
    })
    expect(api.passwordVaultReset).toHaveBeenCalledWith('une nouvelle phrase secrète')
    expect(container.textContent).toContain('Coffre de mots de passe')
  })

  it('switches to a selected shared vault without replacing the local vault', async () => {
    api.passwordVaultOpenShared.mockResolvedValue(true)
    await act(async () => root.render(<PasswordVault />))
    api.passwordVaultStatus.mockResolvedValue({ initialized: true, shared: true, path: '/sync/coffre' })
    await click(button('Ouvrir un coffre partagé'))
    expect(api.passwordVaultOpenShared).toHaveBeenCalledOnce()
    expect(container.textContent).toContain('/sync/coffre')
    expect(button('Revenir au coffre local')).toBeTruthy()
  })

  it('lets the user inspect and explicitly choose a conflicting version', async () => {
    const versions = [
      { id: 'one', createdAt: '2026-01-01T12:00:00.000Z', entries: [{ id: 'entry', service: 'Courriel', username: 'Alice', password: 'secret', url: '', notes: '' }], notes: [] },
      { id: 'two', createdAt: '2026-01-01T12:01:00.000Z', entries: [], notes: [{ id: 'note', title: 'Récupération', content: 'code secret' }] }
    ]
    api.passwordVaultConflicts.mockResolvedValue(versions)
    await act(async () => root.render(<PasswordVault />))
    await unlock()
    expect(container.textContent).toContain('Versions en conflit')
    expect(container.textContent).toContain('Courriel')
    expect(container.textContent).toContain('Récupération')
    expect(container.textContent).not.toContain('Mot de passe : secret')
    const choices = Array.from(container.querySelectorAll('button')).filter((item) => item.textContent?.trim() === 'Conserver cette version')
    await click(choices[1])
    expect(api.passwordVaultResolveConflict).toHaveBeenCalledWith('two', ['one', 'two'])
    expect(container.textContent).toContain('Coffre de mots de passe')
  })

  it('keeps an unsaved draft when a synchronized change prevents saving', async () => {
    api.passwordVaultSave.mockRejectedValue(new Error('Le coffre partagé a changé.'))
    await act(async () => root.render(<PasswordVault />))
    await unlock()
    await click(button('Ajouter un compte'))
    const form = container.querySelector<HTMLFormElement>('.vault-entry-form')!
    const inputs = form.querySelectorAll('input')
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(inputs[0], 'Courriel')
      inputs[0].dispatchEvent(new Event('input', { bubbles: true }))
      setter?.call(inputs[2], 'un secret')
      inputs[2].dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    expect(container.textContent).toContain('Le coffre partagé a changé.')
    vi.mocked(window.confirm).mockReturnValueOnce(false)
    await click(button('Verrouiller'))
    expect(api.passwordVaultLock).not.toHaveBeenCalled()
    expect(container.querySelector<HTMLInputElement>('.vault-entry-form input')?.value).toBe('Courriel')
  })

  it('lets the user consult preserved versions after resolving a conflict', async () => {
    api.passwordVaultStatus.mockResolvedValue({ initialized: true, shared: true, path: '/sync/coffre' })
    api.passwordVaultHistory.mockResolvedValue([{
      id: 'one',
      createdAt: '2026-01-01T12:00:00.000Z',
      entries: [{ id: 'entry', service: 'Ancien compte', username: 'Alice', password: 'ancien secret', url: '', notes: '' }],
      notes: []
    }])
    await act(async () => root.render(<PasswordVault />))
    await unlock()
    await click(button('Historique'))
    expect(container.textContent).toContain('Ancien compte')
    expect(container.textContent).not.toContain('ancien secret')
    await click(button('Afficher'))
    expect(container.textContent).toContain('ancien secret')
    await click(button('Fermer l’historique'))
    expect(container.textContent).not.toContain('ancien secret')
  })
})
