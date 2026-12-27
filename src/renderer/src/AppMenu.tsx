import { useEffect, useRef, useState } from 'react'
import packageInfo from '../../../package.json'
import Icon, { type IconName } from './Icons'

interface AppMenuProps {
  hasWorkspace: boolean
  hasDocument: boolean
  moveMode: boolean
  onNewFile: () => void
  onNewFolder: () => void
  onOpenFile: () => void
  onOpenFolder: () => void
  onMarkdownHelp: () => void
  onOpenRecent: (filePath: string) => void
  onTemplates: () => void
  onToggleMoveMode: () => void
  onPrint: () => void
  onPresent: () => void
  onExport: (format: 'pdf' | 'docx' | 'eml') => void
  onPublishWordPress: () => void
  onWordPressSettings: () => void
}

interface MenuItem {
  icon: IconName
  label: string
  shortcut?: string
  disabled?: boolean
  selected?: boolean
  action: () => void
}

interface GitHubRelease {
  tag_name: string
  html_url: string
  assets: Array<{
    name: string
    browser_download_url: string
  }>
}

function parseVersion(value: string): number[] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+][\w.-]+)?$/.exec(value)
  return match ? match.slice(1, 4).map(Number) : null
}

function isNewerVersion(candidate: string, current: string): boolean {
  const candidateParts = parseVersion(candidate)
  const currentParts = parseVersion(current)
  if (!candidateParts || !currentParts) return false
  for (let index = 0; index < candidateParts.length; index += 1) {
    if (candidateParts[index] !== currentParts[index]) {
      return candidateParts[index] > currentParts[index]
    }
  }
  return false
}

function isTrustedReleaseUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname === 'github.com' &&
      url.pathname.startsWith('/flagage/markdownStudio/releases/')
  } catch {
    return false
  }
}

export default function AppMenu(props: AppMenuProps) {
  const [open, setOpen] = useState(false)
  const [recentFiles, setRecentFiles] = useState<string[]>([])
  const [checkingUpdates, setCheckingUpdates] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void window.workspace.recentFiles().then((files) => {
      if (!cancelled) setRecentFiles(files)
    }).catch(() => {
      if (!cancelled) setRecentFiles([])
    })
    panelRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus()

    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', closeOnOutsidePointer)
    return () => {
      cancelled = true
      window.removeEventListener('pointerdown', closeOnOutsidePointer)
    }
  }, [open])

  function run(action: () => void) {
    setOpen(false)
    action()
  }

  async function checkForUpdates() {
    if (checkingUpdates) return
    setCheckingUpdates(true)
    try {
      const response = await fetch(
        'https://api.github.com/repos/flagage/markdownStudio/releases/latest',
        { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000) }
      )
      if (!response.ok) throw new Error(`GitHub a répondu avec le statut ${response.status}.`)
      const release: GitHubRelease = await response.json()
      if (!release || typeof release.tag_name !== 'string' ||
        typeof release.html_url !== 'string' || !Array.isArray(release.assets)) {
        throw new Error('Les informations de la dernière version sont invalides.')
      }
      const currentVersion = packageInfo.version
      const latestVersion = release.tag_name.replace(/^v/, '')
      if (!isNewerVersion(latestVersion, currentVersion)) {
        window.alert(`MarkdownStudio est à jour (version ${currentVersion}).`)
        return
      }

      const platform = window.navigator.platform.toLowerCase()
      const asset = platform.startsWith('win')
        ? release.assets.find((item) => item.name.toLowerCase().endsWith('.exe'))
        : platform.includes('linux')
          ? release.assets.find((item) => item.name.toLowerCase().endsWith('.appimage')) ??
            release.assets.find((item) => item.name.toLowerCase().endsWith('.deb'))
          : undefined
      const downloadUrl = asset?.browser_download_url
      if (!downloadUrl || !isTrustedReleaseUrl(downloadUrl)) {
        if (!isTrustedReleaseUrl(release.html_url)) {
          throw new Error('Le lien de la version publiée n’est pas valide.')
        }
        window.alert(
          `La version ${latestVersion} est disponible, mais aucun installateur compatible n’a été trouvé. ` +
          'La page de la version va s’ouvrir.'
        )
        window.open(release.html_url, '_blank', 'noopener,noreferrer')
        return
      }

      if (window.confirm(
        `La version ${latestVersion} est disponible (version actuelle : ${currentVersion}). ` +
        'Télécharger l’installateur ? Il faudra ensuite le lancer pour terminer la mise à jour.'
      )) {
        window.open(downloadUrl, '_blank', 'noopener,noreferrer')
      }
    } catch (reason) {
      window.alert(`Impossible de vérifier les mises à jour : ${reason instanceof Error ? reason.message : String(reason)}`)
    } finally {
      setCheckingUpdates(false)
    }
  }

  function moveFocus(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      setOpen(false)
      containerRef.current?.querySelector<HTMLButtonElement>('.app-menu-button')?.focus()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const items = Array.from(
      panelRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []
    )
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'ArrowDown'
      ? items[(index + 1) % items.length]
      : items[(index - 1 + items.length) % items.length]
    next?.focus()
  }

  const fileItems: MenuItem[] = [
    { icon: 'filePlus', label: 'Nouveau fichier…', disabled: !props.hasWorkspace, action: props.onNewFile },
    { icon: 'folderPlus', label: 'Nouveau dossier…', disabled: !props.hasWorkspace, action: props.onNewFolder },
    { icon: 'fileOpen', label: 'Ouvrir un fichier…', shortcut: 'Ctrl O', action: props.onOpenFile },
    { icon: 'folderOpen', label: 'Ouvrir un dossier…', action: props.onOpenFolder },
    { icon: 'template', label: 'Modèles…', action: props.onTemplates },
    {
      icon: 'move',
      label: props.moveMode ? 'Terminer le déplacement' : 'Déplacer des éléments',
      disabled: !props.hasWorkspace,
      selected: props.moveMode,
      action: props.onToggleMoveMode
    }
  ]
  const documentItems: MenuItem[] = [
    { icon: 'split', label: 'Mode présentation', shortcut: 'F5', disabled: !props.hasDocument, action: props.onPresent },
    { icon: 'printer', label: 'Imprimer…', shortcut: 'Ctrl P', disabled: !props.hasDocument, action: props.onPrint },
    { icon: 'filePdf', label: 'Exporter en PDF…', disabled: !props.hasDocument, action: () => props.onExport('pdf') },
    { icon: 'fileWord', label: 'Exporter en Word…', disabled: !props.hasDocument, action: () => props.onExport('docx') },
    { icon: 'mail', label: 'Exporter en e-mail…', disabled: !props.hasDocument, action: () => props.onExport('eml') },
    { icon: 'globe', label: 'Brouillon WordPress', disabled: !props.hasDocument, action: props.onPublishWordPress },
    { icon: 'settings', label: 'Réglages WordPress…', action: props.onWordPressSettings }
  ]

  function renderItems(items: MenuItem[]) {
    return items.map((item) => (
      <button
        key={item.label}
        type="button"
        role="menuitem"
        className={item.selected ? 'selected' : ''}
        disabled={item.disabled}
        onClick={() => run(item.action)}
      >
        <Icon name={item.icon} />
        <span className="app-menu-label">{item.label}</span>
        {item.shortcut && <kbd>{item.shortcut}</kbd>}
      </button>
    ))
  }

  return (
    <div className="app-menu" ref={containerRef}>
      <button
        type="button"
        className={`app-menu-button ${open ? 'open' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <Icon name="menu" />
        Menu
      </button>
      {open && (
        <div className="app-menu-panel" role="menu" aria-label="Menu de l’application" ref={panelRef} onKeyDown={moveFocus}>
          <div className="app-menu-columns">
            <div className="app-menu-section">
              <div className="app-menu-heading">Fichiers</div>
              {renderItems(fileItems)}
            </div>
            <div className="app-menu-section">
              <div className="app-menu-heading">Document actif</div>
              {renderItems(documentItems)}
            </div>
          </div>
          <div className="app-menu-help">
            <button type="button" role="menuitem" onClick={() => run(props.onMarkdownHelp)}>
              <Icon name="help" />
              <span className="app-menu-label">Aide Markdown</span>
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={checkingUpdates}
              onClick={() => {
                setOpen(false)
                void checkForUpdates()
              }}
            >
              <Icon name="settings" />
              <span className="app-menu-label">{checkingUpdates ? 'Recherche de mises à jour…' : 'Mise à jour…'}</span>
            </button>
          </div>
          <div className="app-menu-recent">
            <div className="app-menu-heading">
              Fichiers récents
              {recentFiles.length > 0 && (
                <button
                  type="button"
                  className="app-menu-clear"
                  onClick={() => {
                    void window.workspace.clearRecentFiles().then(() => setRecentFiles([]))
                  }}
                >Effacer</button>
              )}
            </div>
            {recentFiles.length > 0 ? recentFiles.map((filePath) => {
              const separatorIndex = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))
              return (
                <button
                  key={filePath}
                  type="button"
                  role="menuitem"
                  title={filePath}
                  onClick={() => run(() => props.onOpenRecent(filePath))}
                >
                  <Icon name="clock" />
                  <span className="app-menu-label">{filePath.slice(separatorIndex + 1)}</span>
                  <span className="app-menu-path">{filePath.slice(0, separatorIndex)}</span>
                </button>
              )
            }) : <p className="app-menu-empty">Aucun fichier récent</p>}
          </div>
        </div>
      )}
    </div>
  )
}
