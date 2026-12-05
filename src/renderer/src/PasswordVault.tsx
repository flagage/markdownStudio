import { useEffect, useState } from 'react'

interface VaultDraft {
  id?: string
  service: string
  username: string
  password: string
  url: string
  notes: string
}

const emptyDraft: VaultDraft = {
  service: '',
  username: '',
  password: '',
  url: '',
  notes: ''
}

export default function PasswordVault() {
  const [initialized, setInitialized] = useState<boolean | null>(null)
  const [unlocked, setUnlocked] = useState(false)
  const [checkingStatus, setCheckingStatus] = useState(true)
  const [entries, setEntries] = useState<PasswordVaultEntry[]>([])
  const [masterPassword, setMasterPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [draft, setDraft] = useState<VaultDraft | null>(null)
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function checkStatus() {
    setCheckingStatus(true)
    setError(null)
    try {
      const status = await window.workspace.passwordVaultStatus()
      setInitialized(status.initialized)
    } catch (reason) {
      setInitialized(null)
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setCheckingStatus(false)
    }
  }

  useEffect(() => {
    void checkStatus()
  }, [])

  async function unlockOrInitialize(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    if (!initialized && masterPassword !== confirmation) {
      setError('Les deux phrases secrètes ne correspondent pas.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      if (initialized) await window.workspace.passwordVaultUnlock(masterPassword)
      else await window.workspace.passwordVaultInitialize(masterPassword)
      const savedEntries = await window.workspace.passwordVaultList()
      setEntries(savedEntries)
      setUnlocked(true)
      setMasterPassword('')
      setConfirmation('')
    } catch (reason) {
      setMasterPassword('')
      setConfirmation('')
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  async function lockVault() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await window.workspace.passwordVaultLock()
      setEntries([])
      setDraft(null)
      setRevealedIds(new Set())
      setUnlocked(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  async function saveEntry(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || busy) return
    setBusy(true)
    setError(null)
    try {
      setEntries(await window.workspace.passwordVaultSave(draft))
      setDraft(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  async function deleteEntry(entry: PasswordVaultEntry) {
    if (busy || !window.confirm(`Supprimer le compte « ${entry.service} » ?`)) return
    setBusy(true)
    setError(null)
    try {
      setEntries(await window.workspace.passwordVaultDelete(entry.id))
      setRevealedIds((current) => {
        const next = new Set(current)
        next.delete(entry.id)
        return next
      })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  function updateDraft(field: keyof VaultDraft, value: string) {
    setDraft((current) => current ? { ...current, [field]: value } : current)
  }

  if (checkingStatus) {
    return <section className="vault-page"><p role="status">Chargement du coffre…</p></section>
  }

  if (initialized === null) {
    return (
      <section className="vault-page">
        <div className="vault-lock-card">
          <h1>Coffre indisponible</h1>
          <p role="alert">{error ?? 'Impossible de vérifier le coffre.'}</p>
          <button type="button" className="primary" onClick={() => void checkStatus()}>
            Réessayer
          </button>
        </div>
      </section>
    )
  }

  if (!unlocked) {
    return (
      <section className="vault-page">
        <div className="vault-lock-card">
          <div className="vault-lock-icon" aria-hidden="true">⌑</div>
          <h1>{initialized ? 'Déverrouiller le coffre' : 'Créer ton coffre'}</h1>
          <p>
            {initialized
              ? 'Saisis ta phrase secrète maîtresse pour accéder à tes comptes.'
              : 'Choisis une phrase secrète d’au moins 12 caractères. Elle chiffre le coffre et ne peut pas être récupérée.'}
          </p>
          <form className="vault-form" onSubmit={(event) => void unlockOrInitialize(event)}>
            <label htmlFor="vault-master-password">Phrase secrète maîtresse</label>
            <input
              id="vault-master-password"
              type="password"
              autoComplete={initialized ? 'current-password' : 'new-password'}
              autoFocus
              required
              minLength={initialized ? undefined : 12}
              maxLength={1024}
              value={masterPassword}
              onChange={(event) => setMasterPassword(event.target.value)}
              disabled={busy}
            />
            {!initialized && (
              <>
                <label htmlFor="vault-master-password-confirm">Confirmer la phrase secrète</label>
                <input
                  id="vault-master-password-confirm"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={12}
                  maxLength={1024}
                  value={confirmation}
                  onChange={(event) => setConfirmation(event.target.value)}
                  disabled={busy}
                />
              </>
            )}
            {error && <p className="vault-error" role="alert">{error}</p>}
            <button className="primary" type="submit" disabled={busy}>
              {busy ? 'Un instant…' : initialized ? 'Déverrouiller' : 'Créer le coffre'}
            </button>
          </form>
          <p className="vault-security-note">
            Le coffre est chiffré sur cet appareil. La phrase secrète n’est jamais enregistrée.
          </p>
        </div>
      </section>
    )
  }

  const sortedEntries = [...entries].sort((a, b) =>
    a.service.localeCompare(b.service, 'fr', { sensitivity: 'base' })
  )

  return (
    <section className="vault-page">
      <header className="vault-header">
        <div>
          <p className="vault-eyebrow">Stockage local chiffré</p>
          <h1>Coffre de mots de passe</h1>
          <p>{entries.length} compte{entries.length === 1 ? '' : 's'} enregistré{entries.length === 1 ? '' : 's'}</p>
        </div>
        <div className="vault-header-actions">
          <button type="button" className="vault-secondary-button" onClick={() => setDraft({ ...emptyDraft })}>
            Ajouter un compte
          </button>
          <button type="button" className="vault-lock-button" onClick={() => void lockVault()} disabled={busy}>
            Verrouiller
          </button>
        </div>
      </header>
      {error && <p className="vault-error" role="alert">{error}</p>}
      {draft && (
        <form className="vault-entry-form" onSubmit={(event) => void saveEntry(event)}>
          <h2>{draft.id ? 'Modifier le compte' : 'Nouveau compte'}</h2>
          <div className="vault-form-grid">
            <label>
              Service ou site
              <input
                autoFocus
                autoComplete="off"
                required
                maxLength={200}
                value={draft.service}
                onChange={(event) => updateDraft('service', event.target.value)}
                disabled={busy}
              />
            </label>
            <label>
              Nom d’utilisateur
              <input
                autoComplete="off"
                maxLength={500}
                value={draft.username}
                onChange={(event) => updateDraft('username', event.target.value)}
                disabled={busy}
              />
            </label>
            <label>
              Mot de passe
              <input
                type="password"
                autoComplete="new-password"
                required
                maxLength={10000}
                value={draft.password}
                onChange={(event) => updateDraft('password', event.target.value)}
                disabled={busy}
              />
            </label>
            <label>
              Adresse du site
              <input
                type="url"
                autoComplete="off"
                maxLength={2000}
                value={draft.url}
                onChange={(event) => updateDraft('url', event.target.value)}
                disabled={busy}
              />
            </label>
          </div>
          <label className="vault-notes-label">
            Notes
            <textarea
              maxLength={10000}
              value={draft.notes}
              onChange={(event) => updateDraft('notes', event.target.value)}
              disabled={busy}
            />
          </label>
          <div className="vault-form-actions">
            <button type="button" className="vault-secondary-button" onClick={() => setDraft(null)} disabled={busy}>
              Annuler
            </button>
            <button type="submit" className="primary" disabled={busy}>
              {busy ? 'Enregistrement…' : 'Enregistrer'}
            </button>
          </div>
        </form>
      )}
      {sortedEntries.length > 0 ? (
        <div className="vault-entry-list">
          {sortedEntries.map((entry) => {
            const revealed = revealedIds.has(entry.id)
            return (
              <article className="vault-entry-card" key={entry.id}>
                <div className="vault-entry-heading">
                  <div>
                    <h2>{entry.service}</h2>
                    {entry.url && <p>{entry.url}</p>}
                  </div>
                  <div className="vault-entry-actions">
                    <button
                      type="button"
                      className="vault-secondary-button"
                      onClick={() => setDraft({ ...entry })}
                      disabled={busy}
                    >Modifier</button>
                    <button
                      type="button"
                      className="vault-danger-button"
                      onClick={() => void deleteEntry(entry)}
                      disabled={busy}
                    >Supprimer</button>
                  </div>
                </div>
                <dl>
                  {entry.username && (
                    <div><dt>Nom d’utilisateur</dt><dd>{entry.username}</dd></div>
                  )}
                  <div>
                    <dt>Mot de passe</dt>
                    <dd className="vault-secret">
                      <span>{revealed ? entry.password : '••••••••••••'}</span>
                      <button
                        type="button"
                        aria-label={`${revealed ? 'Masquer' : 'Afficher'} le mot de passe de ${entry.service}`}
                        aria-pressed={revealed}
                        onClick={() => setRevealedIds((current) => {
                          const next = new Set(current)
                          if (revealed) next.delete(entry.id)
                          else next.add(entry.id)
                          return next
                        })}
                      >{revealed ? 'Masquer' : 'Afficher'}</button>
                    </dd>
                  </div>
                  {entry.notes && <div><dt>Notes</dt><dd className="vault-entry-notes">{entry.notes}</dd></div>}
                </dl>
              </article>
            )
          })}
        </div>
      ) : !draft ? (
        <div className="vault-empty">
          <h2>Aucun compte enregistré</h2>
          <p>Ajoute un compte pour commencer à remplir ton coffre chiffré.</p>
          <button type="button" className="primary" onClick={() => setDraft({ ...emptyDraft })}>
            Ajouter un compte
          </button>
        </div>
      ) : null}
    </section>
  )
}
