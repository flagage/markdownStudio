import { useEffect, useState } from 'react'

interface VaultDraft {
  id?: string
  service: string
  username: string
  password: string
  url: string
  notes: string
}

interface SecretNoteDraft {
  id?: string
  title: string
  content: string
}

const emptyDraft: VaultDraft = {
  service: '',
  username: '',
  password: '',
  url: '',
  notes: ''
}

function VersionDetails({ version, onChoose, busy }: {
  version: VaultConflictVersion
  onChoose?: () => void
  busy: boolean
}) {
  const [revealed, setRevealed] = useState<Set<string>>(new Set())
  return (
    <details>
      <summary>{new Date(version.createdAt).toLocaleString('fr-FR')} — {version.id}</summary>
      <p>{version.entries.length} compte(s), {version.notes.length} note(s)</p>
      {version.entries.map((entry) => (
        <div key={entry.id}>
          <strong>{entry.service}</strong>
          <p>Identifiant : {entry.username}</p>
          <p>Mot de passe : {revealed.has(entry.id) ? entry.password : '••••••••'}
            <button type="button" aria-label={`${revealed.has(entry.id) ? 'Masquer' : 'Afficher'} le mot de passe de ${entry.service}, version ${version.id}`} onClick={() => setRevealed((current) => {
              const next = new Set(current)
              if (next.has(entry.id)) next.delete(entry.id)
              else next.add(entry.id)
              return next
            })}>{revealed.has(entry.id) ? 'Masquer' : 'Afficher'}</button>
          </p>
          <p>Adresse : {entry.url}</p>
          <p>Notes : {entry.notes}</p>
        </div>
      ))}
      {version.notes.map((note) => <div key={note.id}><strong>{note.title}</strong><pre>{note.content}</pre></div>)}
      {onChoose && <button type="button" className="vault-secondary-button" disabled={busy} onClick={onChoose}>
        Conserver cette version
      </button>}
    </details>
  )
}

export default function PasswordVault() {
  const [initialized, setInitialized] = useState<boolean | null>(null)
  const [unlocked, setUnlocked] = useState(false)
  const [checkingStatus, setCheckingStatus] = useState(true)
  const [location, setLocation] = useState<{ shared: boolean; path: string } | null>(null)
  const [conflicts, setConflicts] = useState<VaultConflictVersion[]>([])
  const [history, setHistory] = useState<VaultConflictVersion[] | null>(null)
  const [entries, setEntries] = useState<PasswordVaultEntry[]>([])
  const [notes, setNotes] = useState<PasswordVaultNote[]>([])
  const [vaultSection, setVaultSection] = useState<'passwords' | 'notes'>('passwords')
  const [masterPassword, setMasterPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [resetMode, setResetMode] = useState(false)
  const [draft, setDraft] = useState<VaultDraft | null>(null)
  const [noteDraft, setNoteDraft] = useState<SecretNoteDraft | null>(null)
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null)
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function checkStatus() {
    setCheckingStatus(true)
    setError(null)
    try {
      const status = await window.workspace.passwordVaultStatus()
      setInitialized(status.initialized)
      setLocation({ shared: status.shared, path: status.path })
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
    if ((!initialized || resetMode) && masterPassword !== confirmation) {
      setError('Les deux phrases secrètes ne correspondent pas.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      if (resetMode) {
        await window.workspace.passwordVaultReset(masterPassword)
        await checkStatus()
      } else if (initialized) {
        await window.workspace.passwordVaultUnlock(masterPassword)
      } else {
        await window.workspace.passwordVaultInitialize(masterPassword)
      }
      setInitialized(true)
      const versions = await window.workspace.passwordVaultConflicts()
      if (versions.length > 0) {
        setConflicts(versions)
        setMasterPassword('')
        setConfirmation('')
        return
      }
      const [savedEntries, savedNotes] = await Promise.all([
        window.workspace.passwordVaultList(),
        window.workspace.passwordVaultListNotes()
      ])
      setEntries(savedEntries)
      setNotes(savedNotes)
      setUnlocked(true)
      setResetMode(false)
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

  function beginReset() {
    if (busy) return
    const message = location?.shared
      ? 'Réinitialiser créera un nouveau coffre local vide avec une nouvelle phrase secrète. Le contenu du coffre partagé ne sera pas modifié. Tous les comptes et notes du coffre local actuel seront définitivement supprimés. Continuer ?'
      : 'Réinitialiser supprimera définitivement tous les comptes et notes du coffre local, puis créera un nouveau coffre vide avec une nouvelle phrase secrète. Cette action est irréversible. Continuer ?'
    if (!window.confirm(message)) return
    setResetMode(true)
    setMasterPassword('')
    setConfirmation('')
    setError(null)
  }

  async function lockVault() {
    if (busy) return
    if ((draft || noteDraft) && !window.confirm('Le brouillon non enregistré sera perdu. Verrouiller le coffre ?')) return
    setBusy(true)
    setError(null)
    try {
      await window.workspace.passwordVaultLock()
      setEntries([])
      setNotes([])
      setDraft(null)
      setNoteDraft(null)
      setSelectedNoteId(null)
      setRevealedIds(new Set())
      setConflicts([])
      setHistory(null)
      setUnlocked(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  async function changeLocation(action: 'open' | 'copy' | 'local') {
    if (busy) return
    if (action === 'copy') {
      if (!window.confirm('Choisis ensuite un dossier déjà synchronisé. Une copie chiffrée sera créée dans « Plumelier-coffre » ; le coffre local restera inchangé. Les brouillons non enregistrés seront perdus. Continuer ?')) return
    } else if ((unlocked || conflicts.length > 0) &&
      !window.confirm('Changer de coffre ferme le coffre actuel. Les modifications non enregistrées seront perdues. Continuer ?')) return
    setBusy(true)
    setError(null)
    try {
      const changed = action === 'open'
        ? await window.workspace.passwordVaultOpenShared()
        : action === 'copy'
          ? await window.workspace.passwordVaultShareCopy()
          : (await window.workspace.passwordVaultUseLocal(), true)
      if (!changed) return
      setUnlocked(false)
      setEntries([])
      setNotes([])
      setDraft(null)
      setNoteDraft(null)
      setSelectedNoteId(null)
      setRevealedIds(new Set())
      setConflicts([])
      setHistory(null)
      setMasterPassword('')
      setConfirmation('')
      await checkStatus()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  async function showHistory() {
    if (busy) return
    if (history) {
      setHistory(null)
      return
    }
    setBusy(true)
    setError(null)
    try {
      setHistory(await window.workspace.passwordVaultHistory())
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  async function resolveConflict(version: VaultConflictVersion) {
    if (busy || !window.confirm('Conserver cette version comme contenu actuel ? Les autres versions restent chiffrées dans l’historique, mais leurs différences ne seront pas fusionnées.')) return
    setBusy(true)
    setError(null)
    try {
      await window.workspace.passwordVaultResolveConflict(version.id, conflicts.map((item) => item.id))
      const [savedEntries, savedNotes] = await Promise.all([
        window.workspace.passwordVaultList(),
        window.workspace.passwordVaultListNotes()
      ])
      setEntries(savedEntries)
      setNotes(savedNotes)
      setConflicts([])
      setRevealedIds(new Set())
      setUnlocked(true)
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

  async function saveNote(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!noteDraft || busy) return
    const title = noteDraft.title.trim() || 'Sans titre'
    setBusy(true)
    setError(null)
    try {
      const savedNotes = await window.workspace.passwordVaultSaveNote({ ...noteDraft, title })
      setNotes(savedNotes)
      const savedNote = savedNotes.find((note) => note.id === noteDraft.id)
      setSelectedNoteId(savedNote?.id ?? null)
      setNoteDraft(null)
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

  async function deleteNote(note: PasswordVaultNote) {
    if (busy || !window.confirm(`Supprimer la note « ${note.title}.md » ?`)) return
    setBusy(true)
    setError(null)
    try {
      setNotes(await window.workspace.passwordVaultDeleteNote(note.id))
      setSelectedNoteId((current) => current === note.id ? null : current)
      setNoteDraft((current) => current?.id === note.id ? null : current)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  function createNote() {
    setSelectedNoteId(null)
    setNoteDraft({ id: window.crypto.randomUUID(), title: '', content: '' })
  }

  function editNote(note: PasswordVaultNote) {
    setSelectedNoteId(note.id)
    setNoteDraft({ ...note })
  }

  function cancelNoteEdit() {
    if (noteDraft && !notes.some((note) => note.id === noteDraft.id)) {
      setSelectedNoteId(null)
    }
    setNoteDraft(null)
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
          <button type="button" className="vault-secondary-button" onClick={() => void changeLocation('local')} disabled={busy}>
            Revenir au coffre local
          </button>
          <button type="button" className="vault-secondary-button" onClick={() => void changeLocation('open')} disabled={busy}>
            Ouvrir un coffre partagé
          </button>
        </div>
      </section>
    )
  }

  if (conflicts.length > 0) {
    return (
      <section className="vault-page">
        <div className="vault-lock-card">
          <h1>Versions en conflit</h1>
          <p>Attends la fin de la synchronisation, puis compare les versions. Choisis celle à conserver comme contenu actuel : les autres restent chiffrées dans l’historique, sans fusion automatique.</p>
          {error && <p className="vault-error" role="alert">{error}</p>}
          {conflicts.map((version) => <VersionDetails key={version.id} version={version} busy={busy} onChoose={() => void resolveConflict(version)} />)}
          <button type="button" className="vault-secondary-button" onClick={() => void lockVault()} disabled={busy}>
            Verrouiller et réessayer après synchronisation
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
          <h1>{resetMode ? 'Réinitialiser le coffre' : initialized ? 'Déverrouiller le coffre' : 'Créer ton coffre'}</h1>
          <p>
            {resetMode
              ? 'Choisis une nouvelle phrase secrète d’au moins 12 caractères. Le coffre actuel sera remplacé par un coffre local vide.'
              : initialized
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
            {(!initialized || resetMode) && (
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
              {busy ? 'Un instant…' : resetMode ? 'Créer le nouveau coffre' : initialized ? 'Déverrouiller' : 'Créer le coffre'}
            </button>
          </form>
          <p className="vault-security-note">
            {location?.shared ? `Coffre partagé : ${location.path}` : 'Coffre local sur cet appareil.'} La phrase secrète n’est jamais enregistrée.
          </p>
          <div className="vault-location-actions">
            {resetMode ? (
              <button type="button" className="vault-secondary-button" onClick={() => {
                setResetMode(false)
                setMasterPassword('')
                setConfirmation('')
                setError(null)
              }} disabled={busy}>
                Annuler la réinitialisation
              </button>
            ) : initialized && (
              <button type="button" className="vault-danger-button" onClick={beginReset} disabled={busy}>
                Réinitialiser le coffre
              </button>
            )}
            <button type="button" className="vault-secondary-button" onClick={() => void changeLocation('open')} disabled={busy}>
              Ouvrir un coffre partagé
            </button>
            {location?.shared && <button type="button" className="vault-secondary-button" onClick={() => void changeLocation('local')} disabled={busy}>
              Revenir au coffre local
            </button>}
          </div>
          {location?.shared && <p className="vault-security-note">Attends la fin de la synchronisation avant d’utiliser le coffre sur une autre machine.</p>}
        </div>
      </section>
    )
  }

  const sortedEntries = [...entries].sort((a, b) =>
    a.service.localeCompare(b.service, 'fr', { sensitivity: 'base' })
  )
  const sortedNotes = [...notes].sort((a, b) =>
    a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' })
  )
  const selectedNote = notes.find((note) => note.id === selectedNoteId) ?? null

  return (
    <section className="vault-page">
      <header className="vault-header">
        <div>
          <p className="vault-eyebrow">{location?.shared ? 'Coffre partagé chiffré' : 'Stockage local chiffré'}</p>
          <h1>{vaultSection === 'passwords' ? 'Coffre de mots de passe' : 'Notes secrètes'}</h1>
          <p>{vaultSection === 'passwords'
            ? `${entries.length} compte${entries.length === 1 ? '' : 's'} enregistré${entries.length === 1 ? '' : 's'}`
            : `${notes.length} note${notes.length === 1 ? '' : 's'} secrète${notes.length === 1 ? '' : 's'}`}</p>
        </div>
        <div className="vault-header-actions">
          {location?.shared && <button type="button" className="vault-secondary-button" onClick={() => void showHistory()} disabled={busy}>
            {history ? 'Fermer l’historique' : 'Historique'}
          </button>}
          {!location?.shared && <button type="button" className="vault-secondary-button" onClick={() => void changeLocation('copy')} disabled={busy}>
            Créer une copie partagée
          </button>}
          <button type="button" className="vault-secondary-button" onClick={() => void changeLocation(location?.shared ? 'local' : 'open')} disabled={busy}>
            {location?.shared ? 'Coffre local' : 'Ouvrir un coffre partagé'}
          </button>
          {vaultSection === 'passwords' ? (
            <button type="button" className="vault-secondary-button" onClick={() => setDraft({ ...emptyDraft })}>
              Ajouter un compte
            </button>
          ) : (
            <button type="button" className="vault-secondary-button" onClick={createNote}>
              Nouvelle note .md
            </button>
          )}
          <button type="button" className="vault-lock-button" onClick={() => void lockVault()} disabled={busy}>
            Verrouiller
          </button>
        </div>
      </header>
      {location?.shared && (
        <p className="vault-shared-notice">
          Coffre : {location.path}. Attends la fin de la synchronisation avant toute modification sur une autre machine.
        </p>
      )}
      <nav className="vault-section-tabs" role="tablist" aria-label="Contenu du coffre">
        <button
          type="button"
          role="tab"
          aria-selected={vaultSection === 'passwords'}
          className={vaultSection === 'passwords' ? 'selected' : ''}
          onClick={() => {
            setVaultSection('passwords')
            setNoteDraft(null)
          }}
        >Mots de passe <span>{entries.length}</span></button>
        <button
          type="button"
          role="tab"
          aria-selected={vaultSection === 'notes'}
          className={vaultSection === 'notes' ? 'selected' : ''}
          onClick={() => {
            setVaultSection('notes')
            setDraft(null)
          }}
        >Notes secrètes <span>{notes.length}</span></button>
      </nav>
      {error && <p className="vault-error" role="alert">{error}</p>}
      {history && (
        <section className="vault-history" aria-label="Historique du coffre">
          <h2>Historique du coffre</h2>
          <p>Les anciennes versions restent chiffrées et peuvent contenir des mots de passe supprimés. Consulte-les pour recopier manuellement les données nécessaires.</p>
          {history.map((version) => <VersionDetails key={version.id} version={version} busy={busy} />)}
        </section>
      )}
      {vaultSection === 'passwords' && draft && (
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
      {vaultSection === 'passwords' && (sortedEntries.length > 0 ? (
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
      ) : null)}
      {vaultSection === 'notes' && (
        <div className="vault-note-workspace">
          <aside className="vault-note-list" aria-label="Fichiers de notes secrètes">
            {sortedNotes.length > 0 ? sortedNotes.map((note) => (
              <button
                type="button"
                key={note.id}
                aria-pressed={selectedNoteId === note.id}
                className={selectedNoteId === note.id && !noteDraft ? 'selected' : ''}
                onClick={() => {
                  setSelectedNoteId(note.id)
                  setNoteDraft(null)
                }}
              >
                <strong>{note.title}.md</strong>
                <span>{note.content.split('\n')[0] || 'Note Markdown'}</span>
              </button>
            )) : (
              <p className="vault-note-list-empty">Aucune note secrète</p>
            )}
          </aside>
          <div className="vault-note-editor">
            {noteDraft ? (
              <form className="vault-note-form" onSubmit={(event) => void saveNote(event)}>
                <h2>{notes.some((note) => note.id === noteDraft.id) ? 'Modifier la note' : 'Nouvelle note Markdown'}</h2>
                <label className="vault-note-title-label">
                  Nom du fichier
                  <span className="vault-note-filename">
                    <input
                      autoFocus
                      maxLength={200}
                      placeholder="Sans titre"
                      value={noteDraft.title}
                      onChange={(event) => setNoteDraft((current) => current
                        ? { ...current, title: event.target.value }
                        : current)}
                      disabled={busy}
                    />
                    <span>.md</span>
                  </span>
                </label>
                <label className="vault-note-content-label">
                  Contenu Markdown
                  <textarea
                    aria-label="Contenu Markdown de la note secrète"
                    spellCheck
                    maxLength={250000}
                    value={noteDraft.content}
                    onChange={(event) => setNoteDraft((current) => current
                      ? { ...current, content: event.target.value }
                      : current)}
                    disabled={busy}
                  />
                </label>
                <div className="vault-form-actions">
                  <button type="button" className="vault-secondary-button" onClick={cancelNoteEdit} disabled={busy}>
                    Annuler
                  </button>
                  <button type="submit" className="primary" disabled={busy}>
                    {busy ? 'Enregistrement…' : 'Enregistrer la note'}
                  </button>
                </div>
              </form>
            ) : selectedNote ? (
              <article className="vault-note-preview">
                <header className="vault-note-preview-header">
                  <h2>{selectedNote.title}.md</h2>
                  <div className="vault-entry-actions">
                    <button type="button" className="vault-secondary-button" onClick={() => editNote(selectedNote)} disabled={busy}>
                      Modifier
                    </button>
                    <button type="button" className="vault-danger-button" onClick={() => void deleteNote(selectedNote)} disabled={busy}>
                      Supprimer
                    </button>
                  </div>
                </header>
                <pre>{selectedNote.content || 'Cette note est vide.'}</pre>
              </article>
            ) : (
              <div className="vault-note-empty">
                <h2>Notes Markdown chiffrées</h2>
                <p>Ces notes restent dans le coffre et ne sont enregistrées qu’après chiffrement.</p>
                <button type="button" className="primary" onClick={createNote}>
                  Nouvelle note .md
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
