import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import MarkdownEditor from './MarkdownEditor'
import LogoMark from './LogoMark'
import { renderMermaidDiagramsForExport } from './mermaidExport'
import AppMenu from './AppMenu'
import Presentation from './Presentation'
import Icon from './Icons'
import MarkdownHelp from './MarkdownHelp'
import PasswordVault from './PasswordVault'
import {
  clearRecoveryDraft,
  getRecoveryDraftKey,
  readRecoveryDraft,
  writeRecoveryDraft
} from './recoveryDrafts'

type Theme = 'light' | 'dark'

const defaultBrandColor = '#546b50'

function isHexColor(value: string | null): value is string {
  return value !== null && /^#[\da-f]{6}$/i.test(value)
}

interface PageFindRequest {
  query: string
  direction: 'previous' | 'next'
  focusEditor: boolean
  advance: boolean
  sequence: number
}

interface OpenDocument {
  path: string
  content: string
  savedContent: string
  external: boolean
}

type DocumentSaveState = 'saving' | 'error' | 'conflict'

interface RecoveryPrompt {
  path: string
  content: string
}

type NewEntryKind = 'file' | 'directory'

interface FileContextMenu {
  entry: WorkspaceEntry
  x: number
  y: number
}

interface RenameDraft {
  entry: WorkspaceEntry
  name: string
}

interface TemplateDraft {
  name: string
  content: string
}

function updateMovedPath(filePath: string, sourcePath: string, destinationPath: string): string {
  const pathParts = filePath.split(/[\\/]/)
  const sourceParts = sourcePath.split(/[\\/]/)
  if (sourceParts.length > pathParts.length ||
    !sourceParts.every((part, index) => pathParts[index] === part)) return filePath
  const remainingParts = pathParts.slice(sourceParts.length)
  const separator = destinationPath.includes('\\') ? '\\' : '/'
  return [destinationPath, ...remainingParts].filter(Boolean).join(separator)
}

function isPathWithinEntry(filePath: string, entryPath: string): boolean {
  const pathParts = filePath.split(/[\\/]/)
  const entryParts = entryPath.split(/[\\/]/)
  return entryParts.length <= pathParts.length &&
    entryParts.every((part, index) => pathParts[index] === part)
}

function getFileUrl(filePath: string): string {
  const normalizedPath = filePath.replace(/\\/g, '/')
  const encodedPath = normalizedPath.split('/').map((part) =>
    /^[a-zA-Z]:$/.test(part) ? part : encodeURIComponent(part)
  ).join('/')
  return `${normalizedPath.startsWith('/') ? 'file://' : 'file:///'}${encodedPath}`
}

function getUnrenderedDiagramsMessage(count: number): string {
  return count === 1
    ? 'Un diagramme Mermaid n’a pas pu être converti en image : il apparaît sous forme de code.'
    : `${count} diagrammes Mermaid n’ont pas pu être convertis en image : ils apparaissent sous forme de code.`
}

function getWorkspaceFilePath(workspacePath: string, filePath: string): string {
  const separator = workspacePath.includes('\\') ? '\\' : '/'
  return `${workspacePath.replace(/[\\/]+$/, '')}${separator}${filePath}`
}

function countExactWordMatches(text: string, query: string): number {
  const normalizedQuery = query.trim()
  if (!normalizedQuery) return 0
  const escapedQuery = normalizedQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(
    `(^|[^\\p{L}\\p{N}\\p{M}_])(${escapedQuery})(?=$|[^\\p{L}\\p{N}\\p{M}_])`,
    'giu'
  )
  return Array.from(text.matchAll(pattern)).length
}

export default function App() {
  const [brandColor, setBrandColor] = useState(() => {
    const savedColor = window.localStorage.getItem('markdown-studio-brand-color')
    return isHexColor(savedColor) ? savedColor : defaultBrandColor
  })
  const [brandColorPickerOpen, setBrandColorPickerOpen] = useState(false)
  const [markdownHelpOpen, setMarkdownHelpOpen] = useState(false)
  const [presenting, setPresenting] = useState(false)
  const [theme, setTheme] = useState<Theme>(() => {
    const savedTheme = window.localStorage.getItem('markdown-studio-theme')
    if (savedTheme === 'light' || savedTheme === 'dark') return savedTheme
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  })
  const [workspace, setWorkspace] = useState<WorkspaceInfo | null>(null)
  const [directory, setDirectory] = useState('.')
  const [entries, setEntries] = useState<WorkspaceEntry[]>([])
  const [searchQuery, setSearchQuery] = useState('')
  const [pageSearchQuery, setPageSearchQuery] = useState('')
  const [pageFindRequest, setPageFindRequest] = useState<PageFindRequest | null>(null)
  const [searchResults, setSearchResults] = useState<WorkspaceEntry[]>([])
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [documents, setDocuments] = useState<OpenDocument[]>([])
  const [saveStates, setSaveStates] = useState<Record<string, DocumentSaveState>>({})
  const [recoveryPrompt, setRecoveryPrompt] = useState<RecoveryPrompt | null>(null)
  const [activePath, setActivePath] = useState<string | null>(null)
  const [focusDocumentPath, setFocusDocumentPath] = useState<string | null>(null)
  const [splitView, setSplitView] = useState(false)
  const [splitPaths, setSplitPaths] = useState<[string | null, string | null]>([null, null])
  const [newEntryKind, setNewEntryKind] = useState<NewEntryKind | null>(null)
  const [newEntryName, setNewEntryName] = useState('')
  const [creatingEntry, setCreatingEntry] = useState(false)
  const [createEntryError, setCreateEntryError] = useState<string | null>(null)
  const [selectedTemplateId, setSelectedTemplateId] = useState('')
  const [templates, setTemplates] = useState<UserTemplate[]>([])
  const [templateManagerOpen, setTemplateManagerOpen] = useState(false)
  const [templateDraft, setTemplateDraft] = useState<TemplateDraft | null>(null)
  const [templateError, setTemplateError] = useState<string | null>(null)
  const [savingTemplate, setSavingTemplate] = useState(false)
  const [passwordVaultOpen, setPasswordVaultOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [wordpressSettingsOpen, setWordpressSettingsOpen] = useState(false)
  const [wordpressSiteUrl, setWordpressSiteUrl] = useState('')
  const [wordpressUsername, setWordpressUsername] = useState('')
  const [wordpressPassword, setWordpressPassword] = useState('')
  const [wordpressConfigured, setWordpressConfigured] = useState(false)
  const [savingWordpressSettings, setSavingWordpressSettings] = useState(false)
  const [publishingWordpress, setPublishingWordpress] = useState(false)
  const [wordpressSettingsError, setWordpressSettingsError] = useState<string | null>(null)
  const [wordpressSuccess, setWordpressSuccess] = useState<{ title: string; url: string } | null>(null)
  const [fileDragOver, setFileDragOver] = useState(false)
  const [moveMode, setMoveMode] = useState(false)
  const [draggedEntry, setDraggedEntry] = useState<WorkspaceEntry | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const [fileContextMenu, setFileContextMenu] = useState<FileContextMenu | null>(null)
  const [renameDraft, setRenameDraft] = useState<RenameDraft | null>(null)
  const [renamingEntry, setRenamingEntry] = useState(false)
  const [renameEntryError, setRenameEntryError] = useState<string | null>(null)
  const documentsRef = useRef(documents)
  const saveQueues = useRef(new Map<string, Promise<boolean>>())
  const openMarkdownFileRef = useRef<() => void>(() => {})
  const printDocumentRef = useRef<() => void>(() => {})
  const exportDocumentRef = useRef<(format: 'pdf' | 'docx' | 'eml') => Promise<void>>(
    async () => {}
  )
  const openWordpressSettingsRef = useRef<() => Promise<void>>(async () => {})
  const publishWordpressDraftRef = useRef<() => Promise<void>>(async () => {})
  const openDroppedMarkdownFileRef = useRef<(filePath: string) => Promise<void>>(
    async () => {}
  )
  const searchInputRef = useRef<HTMLInputElement>(null)
  const pageSearchInputRef = useRef<HTMLInputElement>(null)
  const brandRef = useRef<HTMLDivElement>(null)
  documentsRef.current = documents
  const activeDocument = documents.find((document) => document.path === activePath) ?? null
  const pageSearchMatchCount = useMemo(
    () => activeDocument ? countExactWordMatches(activeDocument.content, pageSearchQuery) : 0,
    [activeDocument?.content, pageSearchQuery]
  )
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
    window.localStorage.setItem('markdown-studio-theme', theme)
    window.dispatchEvent(new CustomEvent('markdown-studio-theme-change', { detail: theme }))
  }, [theme])
  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--brand-color', brandColor)
    window.localStorage.setItem('markdown-studio-brand-color', brandColor)
  }, [brandColor])

  useEffect(() => {
    if (!brandColorPickerOpen) return
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !brandRef.current?.contains(event.target)) {
        setBrandColorPickerOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setBrandColorPickerOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [brandColorPickerOpen])

  const parentDirectory = useMemo(() => {
    if (directory === '.') return null
    const parent = directory.split(/[\\/]/).slice(0, -1).join('/')
    return parent || '.'
  }, [directory])

  async function loadDirectory(path: string) {
    try {
      const nextEntries = await window.workspace.list(path)
      await window.workspace.rememberDirectory(path)
      setEntries(nextEntries)
      setDirectory(path)
      setError(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  async function togglePasswordVault() {
    if (!passwordVaultOpen) {
      setPasswordVaultOpen(true)
      return
    }
    try {
      await window.workspace.passwordVaultLock()
      setPasswordVaultOpen(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  useEffect(() => {
    let cancelled = false
    void window.workspace.restore().then(async (restored) => {
      if (!restored) return
      const restoredEntries = await window.workspace.list(restored.directory)
      if (cancelled) return
      setWorkspace(restored.workspace)
      setDirectory(restored.directory)
      setEntries(restoredEntries)
      setError(null)
    }).catch((reason: unknown) => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason))
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const query = searchQuery.trim()
    if (!workspace || !query) {
      setSearchResults([])
      setSearchLoading(false)
      setSearchError(null)
      return
    }

    setSearchResults([])
    setSearchLoading(true)
    setSearchError(null)
    const timeout = window.setTimeout(() => {
      void window.workspace.search(directory, query).then((results) => {
        if (cancelled) return
        setSearchResults(results)
        setSearchLoading(false)
      }).catch((reason: unknown) => {
        if (cancelled) return
        setSearchError(reason instanceof Error ? reason.message : String(reason))
        setSearchLoading(false)
      })
    }, 180)

    return () => {
      cancelled = true
      window.clearTimeout(timeout)
    }
  }, [directory, searchQuery, workspace?.path])

  useEffect(() => {
    const onSearchShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'f') return
      if (event.shiftKey) {
        event.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
        return
      }
      event.preventDefault()
      if (activeDocument) {
        pageSearchInputRef.current?.focus()
        pageSearchInputRef.current?.select()
      } else {
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      }
    }
    window.addEventListener('keydown', onSearchShortcut)
    return () => window.removeEventListener('keydown', onSearchShortcut)
  }, [activeDocument])

  function updatePageSearch(
    query: string,
    direction: 'previous' | 'next' = 'next',
    focusEditor = false,
    advance = false
  ) {
    setPageSearchQuery(query)
    setPageFindRequest((current) => ({
      query: query.trim(),
      direction,
      focusEditor,
      advance,
      sequence: (current?.sequence ?? 0) + 1
    }))
  }

  useEffect(() => window.workspace.onOpenFile(() => openMarkdownFileRef.current()), [])
  useEffect(() => window.workspace.onPrintDocument(() => printDocumentRef.current()), [])
  useEffect(() => window.workspace.onExportDocument((format) => {
    void exportDocumentRef.current(format)
  }), [])
  useEffect(() => window.workspace.onWordPressSettings(() => {
    void openWordpressSettingsRef.current()
  }), [])
  useEffect(() => window.workspace.onWordPressPublish(() => {
    void publishWordpressDraftRef.current()
  }), [])
  useEffect(() => {
    let cancelled = false
    const openPendingFiles = () => {
      void window.workspace.takePendingFiles().then(async (filePaths) => {
        if (!cancelled) {
          for (const filePath of filePaths) {
            await openDroppedMarkdownFileRef.current(filePath)
          }
        }
      }).catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason))
      })
    }
    const unsubscribeFilesOpened = window.workspace.onFilesOpened(openPendingFiles)
    const unsubscribeFilesDropped = window.workspace.onFilesDropped((filePaths) => {
      void (async () => {
        for (const filePath of filePaths) {
          await openDroppedMarkdownFileRef.current(filePath)
        }
      })()
    })
    openPendingFiles()
    return () => {
      cancelled = true
      unsubscribeFilesOpened()
      unsubscribeFilesDropped()
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void window.workspace.listTemplates().then((loadedTemplates) => {
      if (!cancelled) setTemplates(loadedTemplates)
    }).catch((reason: unknown) => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason))
    })
    return () => {
      cancelled = true
    }
  }, [])

  async function openWorkspace() {
    if (!(await saveAllDocuments())) return
    try {
      const selected = await window.workspace.select()
      if (selected) {
        if (selected.path === workspace?.path) return
        setWorkspace(selected)
        setDocuments([])
        setActivePath(null)
        setSplitPaths([null, null])
        setSplitView(false)
        await loadDirectory('.')
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  async function openMarkdownFile() {
    if (activePath && !(await saveFile(activePath))) return
    try {
      const selected = await window.workspace.openFile()
      setError(null)
      if (selected) openLoadedDocument(selected.path, selected.content, true)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  async function openDroppedMarkdownFile(filePath: string) {
    if (!filePath.toLowerCase().endsWith('.md')) {
      setError('Seuls les fichiers Markdown (.md) peuvent être ouverts.')
      return
    }
    if (activePath && !(await saveFile(activePath))) return
    try {
      const dropped = await window.workspace.openDroppedFile(filePath)
      setError(null)
      openLoadedDocument(dropped.path, dropped.content, true)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  openMarkdownFileRef.current = () => void openMarkdownFile()
  openDroppedMarkdownFileRef.current = openDroppedMarkdownFile

  function openLoadedDocument(path: string, content: string, external: boolean) {
    const existing = documents.find((document) => document.path === path)
    if (existing) {
      setActivePath(path)
      if (splitView) {
        setSplitPaths([path, splitPaths[1] === path ? splitPaths[0] : splitPaths[1]])
      }
      return
    }
    checkForRecoveryDraft(path, content, external)
    const previousPath = activePath
    setDocuments((current) => [...current, {
      path,
      content,
      savedContent: content,
      external
    }])
    setActivePath(path)
    if (splitView) setSplitPaths([path, previousPath])
  }

  async function openEntry(entry: WorkspaceEntry) {
    if (entry.kind === 'directory') {
      await loadDirectory(entry.path)
      return
    }
    if (!entry.name.toLowerCase().endsWith('.md')) return

    if (activePath && !(await saveFile(activePath))) return
    const existing = documents.find((document) => document.path === entry.path)
    if (existing) {
      if (splitView) {
        setSplitPaths([entry.path, splitPaths[1] === entry.path ? splitPaths[0] : splitPaths[1]])
      }
      setActivePath(entry.path)
      return
    }

    try {
      const text = await window.workspace.read(entry.path)
      setError(null)
      checkForRecoveryDraft(entry.path, text, false)
      const previousPath = activePath
      setDocuments((current) => [...current, {
        path: entry.path,
        content: text,
        savedContent: text,
        external: false
      }])
      setActivePath(entry.path)
      if (splitView) setSplitPaths([entry.path, previousPath])
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  function checkForRecoveryDraft(path: string, savedContent: string, external: boolean) {
    const key = getRecoveryDraftKey(path, external, workspace?.path ?? null)
    try {
      const recoveredContent = readRecoveryDraft(window.localStorage, key)
      if (recoveredContent === null) return
      if (recoveredContent === savedContent) {
        clearRecoveryDraft(window.localStorage, key)
        return
      }
      setRecoveryPrompt({ path, content: recoveredContent })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  function updateSaveState(path: string, state: DocumentSaveState | null) {
    setSaveStates((current) => {
      if (state === null) {
        const { [path]: _removed, ...remaining } = current
        return remaining
      }
      return { ...current, [path]: state }
    })
  }

  function updateDocument(path: string, content: string) {
    setDocuments((current) =>
      current.map((document) => (document.path === path ? { ...document, content } : document))
    )
    if (saveStates[path] === 'error') updateSaveState(path, null)
    setError(null)
  }

  async function saveFile(path: string | null = activePath, overwrite = false) {
    if (!path) return true
    const previousSave = saveQueues.current.get(path)
    const saveTask = (async () => {
      if (previousSave) await previousSave.catch(() => {})
      const document = documentsRef.current.find((item) => item.path === path)
      if (!document || document.content === document.savedContent) return true
      const content = document.content
      updateSaveState(path, 'saving')
      const saved = document.external
        ? await window.workspace.writeExternal(path, content, document.savedContent, overwrite)
        : await window.workspace.write(path, content, document.savedContent, overwrite)
      if (!saved) {
        updateSaveState(path, 'conflict')
        setError(null)
        return false
      }
      setDocuments((current) =>
        current.map((item) =>
          item.path === path ? { ...item, savedContent: content } : item
        )
      )
      updateSaveState(path, null)
      let recoveryCleared = true
      if (documentsRef.current.find((item) => item.path === path)?.content === content) {
        try {
          clearRecoveryDraft(
            window.localStorage,
            getRecoveryDraftKey(path, document.external, workspace?.path ?? null)
          )
        } catch (reason) {
          recoveryCleared = false
          setError(reason instanceof Error ? reason.message : String(reason))
        }
      }
      if (recoveryCleared) setError(null)
      return true
    })()
    saveQueues.current.set(path, saveTask)
    try {
      return await saveTask
    } catch (reason) {
      updateSaveState(path, 'error')
      setError(reason instanceof Error ? reason.message : String(reason))
      return false
    } finally {
      if (saveQueues.current.get(path) === saveTask) saveQueues.current.delete(path)
    }
  }

  async function saveAllDocuments() {
    for (const document of documentsRef.current) {
      if (!(await saveFile(document.path))) return false
    }
    return true
  }

  async function reloadConflictedDocument(path: string) {
    const document = documentsRef.current.find((item) => item.path === path)
    if (!document) return
    try {
      const content = document.external
        ? (await window.workspace.openDroppedFile(path)).content
        : await window.workspace.read(path)
      setDocuments((current) => current.map((item) =>
        item.path === path ? { ...item, content, savedContent: content } : item
      ))
      updateSaveState(path, null)
      clearRecoveryDraft(
        window.localStorage,
        getRecoveryDraftKey(path, document.external, workspace?.path ?? null)
      )
      setError(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  function restoreRecoveryDraft() {
    if (!recoveryPrompt) return
    setDocuments((current) => current.map((document) =>
      document.path === recoveryPrompt.path
        ? { ...document, content: recoveryPrompt.content }
        : document
    ))
    setRecoveryPrompt(null)
  }

  function discardRecoveryDraft() {
    if (!recoveryPrompt) return
    const document = documentsRef.current.find((item) => item.path === recoveryPrompt.path)
    if (!document) {
      setRecoveryPrompt(null)
      return
    }
    try {
      clearRecoveryDraft(
        window.localStorage,
        getRecoveryDraftKey(document.path, document.external, workspace?.path ?? null)
      )
      setRecoveryPrompt(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  function printDocument() {
    if (!activePath || !documentsRef.current.some((document) => document.path === activePath)) {
      setError('Aucun document Markdown actif à imprimer.')
      return
    }
    window.print()
  }
  printDocumentRef.current = printDocument

  async function exportDocument(format: 'pdf' | 'docx' | 'eml') {
    if (!activePath || !(await saveFile(activePath))) return
    const document = documentsRef.current.find((item) => item.path === activePath)
    if (!document) {
      setError('Aucun document Markdown actif à exporter.')
      return
    }

    try {
      const markdownPath = document.external
        ? document.path
        : workspace ? getWorkspaceFilePath(workspace.path, document.path) : null
      if (!markdownPath) {
        setError('Le dossier de travail du document est introuvable.')
        return
      }
      const { diagrams, failedCount } = await renderMermaidDiagramsForExport(document.content)
      const exportedPath = await window.workspace.exportDocument(
        format,
        document.content,
        markdownPath,
        diagrams
      )
      setError(exportedPath && failedCount > 0 ? getUnrenderedDiagramsMessage(failedCount) : null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }
  exportDocumentRef.current = exportDocument

  async function openWordpressSettings() {
    try {
      const settings = await window.workspace.getWordPressSettings()
      setWordpressSiteUrl(settings.siteUrl)
      setWordpressUsername(settings.username)
      setWordpressPassword('')
      setWordpressConfigured(settings.configured)
      setWordpressSettingsError(null)
      setWordpressSettingsOpen(true)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }
  openWordpressSettingsRef.current = openWordpressSettings

  async function saveWordpressSettings(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (savingWordpressSettings) return
    setSavingWordpressSettings(true)
    setWordpressSettingsError(null)
    try {
      const settings = await window.workspace.saveWordPressSettings(
        wordpressSiteUrl,
        wordpressUsername,
        wordpressPassword
      )
      setWordpressSiteUrl(settings.siteUrl)
      setWordpressUsername(settings.username)
      setWordpressConfigured(settings.configured)
      setWordpressPassword('')
      setWordpressSettingsOpen(false)
      setError(null)
    } catch (reason) {
      setWordpressSettingsError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setSavingWordpressSettings(false)
    }
  }

  async function publishWordpressDraft() {
    if (!activePath || !(await saveFile(activePath))) {
      if (!activePath) setError('Ouvre un document Markdown avant de créer un brouillon WordPress.')
      return
    }
    const document = documentsRef.current.find((item) => item.path === activePath)
    if (!document) {
      setError('Aucun document Markdown actif à publier.')
      return
    }
    const markdownPath = document.external
      ? document.path
      : workspace ? getWorkspaceFilePath(workspace.path, document.path) : null
    if (!markdownPath) {
      setError('Le dossier de travail du document est introuvable.')
      return
    }

    setPublishingWordpress(true)
    setWordpressSuccess(null)
    try {
      const { diagrams, failedCount } = await renderMermaidDiagramsForExport(document.content)
      const result = await window.workspace.publishWordPressDraft(
        document.content,
        markdownPath,
        diagrams
      )
      setError(failedCount > 0 ? getUnrenderedDiagramsMessage(failedCount) : null)
      setWordpressSuccess(result)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setPublishingWordpress(false)
    }
  }
  publishWordpressDraftRef.current = publishWordpressDraft

  async function activateDocument(path: string) {
    if (path === activePath) return true
    if (activePath && !(await saveFile(activePath))) return false
    setActivePath(path)
    return true
  }

  async function closeDocument(path: string, keepRecoveryDraft = false) {
    const document = documents.find((item) => item.path === path)
    if (!document) return
    if (keepRecoveryDraft) {
      for (const item of documentsRef.current) {
        if (item.path !== path && !(await saveFile(item.path))) return
      }
      if (document.content !== document.savedContent) {
        try {
          writeRecoveryDraft(
            window.localStorage,
            getRecoveryDraftKey(path, document.external, workspace?.path ?? null),
            document.content
          )
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : String(reason))
          return
        }
      }
    } else if (!(await saveAllDocuments())) {
      return
    }

    const remaining = documents.filter((item) => item.path !== path)
    const nextActive = activePath === path
      ? remaining[Math.max(0, documents.findIndex((item) => item.path === path) - 1)]?.path ?? null
      : activePath
    setDocuments(remaining)
    updateSaveState(path, null)
    setActivePath(nextActive)
    setSplitPaths(([left, right]) => {
      let nextLeft = left === path ? nextActive : left
      let nextRight = right === path ? null : right
      if (!remaining.some((item) => item.path === nextLeft)) nextLeft = remaining[0]?.path ?? null
      if (!remaining.some((item) => item.path === nextRight) || nextRight === nextLeft) {
        nextRight = remaining.find((item) => item.path !== nextLeft)?.path ?? null
      }
      return [nextLeft, nextRight]
    })
  }

  async function closeOtherDocuments() {
    if (!activePath || !documentsRef.current.some((document) => document.path === activePath)) return
    if (!(await saveAllDocuments())) return

    const remaining = documentsRef.current.filter((document) => document.path === activePath)
    if (remaining.length === 0) return
    setDocuments(remaining)
    setActivePath(activePath)
    setSplitView(false)
    setSplitPaths([activePath, null])
  }

  function toggleSplitView() {
    if (splitView) {
      setSplitView(false)
      return
    }
    if (documents.length < 2) {
      setError('Ouvre au moins deux fichiers Markdown pour les afficher côte à côte.')
      return
    }
    const other = documents.find((document) => document.path !== activePath)
    setSplitPaths([activePath, other?.path ?? null])
    setSplitView(true)
    setError(null)
  }

  async function selectPaneDocument(index: 0 | 1, path: string) {
    if (activePath && !(await saveFile(activePath))) return
    setSplitPaths((current) => {
      const next: [string | null, string | null] = [...current]
      if (next[1 - index] === path) next[1 - index] = next[index]
      next[index] = path
      return next
    })
    setActivePath(path)
  }

  function openCreateEntry(kind: NewEntryKind) {
    setNewEntryKind(kind)
    setNewEntryName('')
    setSelectedTemplateId('')
    setCreateEntryError(null)
    setError(null)
  }

  function closeCreateEntry() {
    if (creatingEntry) return
    setNewEntryKind(null)
    setNewEntryName('')
    setSelectedTemplateId('')
    setCreateEntryError(null)
  }

  async function moveEntry(entry: WorkspaceEntry, destinationDirectory: string) {
    if (entry.path === destinationDirectory || !(await saveAllDocuments())) return
    try {
      const newPath = await window.workspace.move(entry.path, destinationDirectory)
      setDocuments((current) => current.map((document) => ({
        ...document,
        path: updateMovedPath(document.path, entry.path, newPath)
      })))
      setActivePath((current) => current ? updateMovedPath(current, entry.path, newPath) : null)
      setSplitPaths((current) => current.map((currentPath) =>
        currentPath ? updateMovedPath(currentPath, entry.path, newPath) : null
      ) as [string | null, string | null])
      const nextEntries = await window.workspace.list(directory)
      await window.workspace.rememberDirectory(directory)
      setEntries(nextEntries)
      setError(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setDraggedEntry(null)
      setDropTarget(null)
      setMoveMode(false)
    }
  }

  function showFileContextMenu(event: React.MouseEvent<HTMLButtonElement>, entry: WorkspaceEntry) {
    if (moveMode) return
    event.preventDefault()
    setFileContextMenu({
      entry,
      x: Math.min(event.clientX, window.innerWidth - 268),
      y: Math.min(event.clientY, window.innerHeight - 190)
    })
  }

  async function duplicateEntry(entry: WorkspaceEntry) {
    setFileContextMenu(null)
    if (!(await saveAllDocuments())) return
    try {
      await window.workspace.duplicate(entry.path)
      const nextEntries = await window.workspace.list(directory)
      setEntries(nextEntries)
      setError(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  async function revealEntry(entry: WorkspaceEntry) {
    setFileContextMenu(null)
    try {
      await window.workspace.reveal(entry.path)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  async function deleteEntry(entry: WorkspaceEntry) {
    setFileContextMenu(null)
    const targetType = entry.kind === 'directory' ? 'dossier' : 'fichier'
    const scope = entry.kind === 'directory' ? ' et tout son contenu' : ''
    if (!window.confirm(`Supprimer le ${targetType} « ${entry.name} »${scope} ? Cette action est irréversible.`)) {
      return
    }
    if (!(await saveAllDocuments())) return

    try {
      await window.workspace.delete(entry.path)
      const deletedDocuments = documentsRef.current.filter((document) =>
        isPathWithinEntry(document.path, entry.path)
      )
      const remainingDocuments = documentsRef.current.filter((document) =>
        !isPathWithinEntry(document.path, entry.path)
      )
      const previousDocumentIndex = deletedDocuments.reduce(
        (index, document) => Math.min(
          index,
          documentsRef.current.findIndex((item) => item.path === document.path)
        ),
        documentsRef.current.length
      )
      const nextActivePath = activePath && isPathWithinEntry(activePath, entry.path)
        ? remainingDocuments[Math.max(0, previousDocumentIndex - 1)]?.path ??
          remainingDocuments[0]?.path ?? null
        : activePath
      setDocuments(remainingDocuments)
      setActivePath(nextActivePath)
      setSplitPaths((current) => current.map((currentPath) =>
        currentPath && !isPathWithinEntry(currentPath, entry.path) ? currentPath : null
      ) as [string | null, string | null])
      setEntries((current) => current.filter((item) => item.path !== entry.path))
      const nextEntries = await window.workspace.list(directory)
      setEntries(nextEntries)
      setError(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  function openRenameEntry(entry: WorkspaceEntry) {
    setFileContextMenu(null)
    setRenameDraft({ entry, name: entry.name })
    setRenameEntryError(null)
  }

  async function renameEntry(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!renameDraft || renamingEntry) return
    const newName = renameDraft.name.trim()
    if (!newName) {
      setRenameEntryError('Saisis un nom avant de continuer.')
      return
    }

    setRenamingEntry(true)
    setRenameEntryError(null)
    try {
      if (!(await saveAllDocuments())) return
      const newPath = await window.workspace.rename(renameDraft.entry.path, newName)
      setDocuments((current) => current.map((document) => ({
        ...document,
        path: updateMovedPath(document.path, renameDraft.entry.path, newPath)
      })))
      setActivePath((current) =>
        current ? updateMovedPath(current, renameDraft.entry.path, newPath) : null
      )
      setSplitPaths((current) => current.map((currentPath) =>
        currentPath ? updateMovedPath(currentPath, renameDraft.entry.path, newPath) : null
      ) as [string | null, string | null])
      setRenameDraft(null)
      const nextEntries = await window.workspace.list(directory)
      setEntries(nextEntries)
      setError(null)
    } catch (reason) {
      setRenameEntryError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setRenamingEntry(false)
    }
  }

  async function createTemplateFromFile(entry: WorkspaceEntry) {
    setFileContextMenu(null)
    if (!(await saveAllDocuments())) return
    try {
      const content = await window.workspace.read(entry.path)
      const name = entry.name.replace(/\.md$/i, '')
      setTemplateDraft({ name, content })
      setTemplateError(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  function openTemplateManager() {
    setTemplateManagerOpen(true)
    setTemplateError(null)
  }

  function openNewTemplate() {
    setTemplateDraft({ name: '', content: '' })
    setTemplateError(null)
  }

  async function saveTemplate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!templateDraft || savingTemplate) return
    setSavingTemplate(true)
    setTemplateError(null)
    try {
      const savedTemplates = await window.workspace.createTemplate(
        templateDraft.name.trim(),
        templateDraft.content
      )
      setTemplates(savedTemplates)
      setTemplateDraft(null)
      setTemplateManagerOpen(true)
    } catch (reason) {
      setTemplateError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setSavingTemplate(false)
    }
  }

  async function deleteTemplate(template: UserTemplate) {
    setTemplateError(null)
    try {
      const remainingTemplates = await window.workspace.deleteTemplate(template.id)
      setTemplates(remainingTemplates)
      if (selectedTemplateId === template.id) setSelectedTemplateId('')
    } catch (reason) {
      setTemplateError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'F5' && activeDocument) {
        event.preventDefault()
        setPresenting(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeDocument])

  useEffect(() => {
    if (!fileContextMenu) return
    const onPointerDown = () => setFileContextMenu(null)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFileContextMenu(null)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [fileContextMenu])

  useEffect(() => {
    if (!renameDraft) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !renamingEntry) {
        setRenameDraft(null)
        setRenameEntryError(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [renameDraft, renamingEntry])

  function clickEntry(entry: WorkspaceEntry) {
    if (!moveMode) {
      void openEntry(entry)
      return
    }
    if (!draggedEntry || draggedEntry.path === entry.path || entry.kind !== 'directory') {
      setDraggedEntry(entry)
      return
    }
    void moveEntry(draggedEntry, entry.path)
  }

  function handleDrop(event: React.DragEvent, destinationDirectory: string) {
    event.preventDefault()
    if (draggedEntry) void moveEntry(draggedEntry, destinationDirectory)
    setDropTarget(null)
  }

  async function createEntry(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!newEntryKind || creatingEntry) return
    const name = newEntryName.trim()
    if (!name) {
      setCreateEntryError('Saisis un nom avant de continuer.')
      return
    }

    setCreatingEntry(true)
    setCreateEntryError(null)
    try {
      const templateContent = newEntryKind === 'file'
        ? templates.find((template) => template.id === selectedTemplateId)?.content ?? ''
        : ''
      const createdPath = await window.workspace.create(directory, name, newEntryKind, templateContent)
      await loadDirectory(directory)
      if (newEntryKind === 'file' && createdPath) {
        const previousPath = activePath
        setDocuments((current) => [...current, {
          path: createdPath,
          content: templateContent,
          savedContent: templateContent,
          external: false
        }])
        setActivePath(createdPath)
        setFocusDocumentPath(createdPath)
        if (splitView) setSplitPaths([createdPath, previousPath])
      }
      setNewEntryKind(null)
      setNewEntryName('')
    } catch (reason) {
      setCreateEntryError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setCreatingEntry(false)
    }
  }

  useEffect(() => {
    if (!newEntryKind) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeCreateEntry()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [newEntryKind, creatingEntry])

  useEffect(() => {
    if (!templateManagerOpen && !templateDraft) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || savingTemplate) return
      if (templateDraft) setTemplateDraft(null)
      else setTemplateManagerOpen(false)
      setTemplateError(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [templateManagerOpen, templateDraft, savingTemplate])

  useEffect(() => {
    const timers: number[] = []
    for (const document of documents) {
      if (document.content === document.savedContent) continue
      const recoveryKey = getRecoveryDraftKey(
        document.path,
        document.external,
        workspace?.path ?? null
      )
      const draftContent = document.content
      timers.push(window.setTimeout(() => {
        try {
          writeRecoveryDraft(window.localStorage, recoveryKey, draftContent)
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : String(reason))
        }
      }, 200))
      timers.push(window.setTimeout(() => void saveFile(document.path), 700))
    }

    const persistRecoveryDrafts = () => {
      for (const document of documents) {
        if (document.content === document.savedContent) continue
        try {
          writeRecoveryDraft(
            window.localStorage,
            getRecoveryDraftKey(document.path, document.external, workspace?.path ?? null),
            document.content
          )
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : String(reason))
        }
      }
    }
    window.addEventListener('beforeunload', persistRecoveryDrafts)
    return () => {
      timers.forEach(window.clearTimeout)
      window.removeEventListener('beforeunload', persistRecoveryDrafts)
    }
  }, [documents, workspace?.path])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void saveFile()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  function renderEditorPane(path: string | null, index?: 0 | 1) {
    const document = documents.find((item) => item.path === path)
    return (
      <section
        className={`document-pane ${activePath === path ? 'focused-pane' : ''}`}
        key={index ?? 'single'}
        onFocusCapture={() => path && void activateDocument(path)}
      >
        {splitView && (
          <div className="pane-header">
            <select
              aria-label={`Fichier du panneau ${index === 0 ? 'gauche' : 'droit'}`}
              value={document?.path ?? ''}
              onChange={(event) => {
                if (index !== undefined) void selectPaneDocument(index, event.target.value)
              }}
            >
              {!document && <option value="">Choisir un fichier…</option>}
              {documents.map((item) => (
                <option key={item.path} value={item.path}>{item.path.split(/[\\/]/).at(-1)}</option>
              ))}
            </select>
            {document?.content !== document?.savedContent && <span className="pane-dirty">Modifié</span>}
          </div>
        )}
        {document ? (
          <MarkdownEditor
            key={document.path}
            value={document.content}
            savedValue={document.savedContent}
            onChange={(content) => updateDocument(document.path, content)}
            findRequest={activePath === document.path ? pageFindRequest : null}
            findQuery={pageSearchQuery}
            findInputRef={activePath === document.path ? pageSearchInputRef : null}
            findMatchCount={activePath === document.path ? pageSearchMatchCount : 0}
            onFindQueryChange={(query) => updatePageSearch(query)}
            onFindNext={(direction) => updatePageSearch(pageSearchQuery, direction, true, true)}
            documentPath={document.external || !workspace
              ? document.path
              : getWorkspaceFilePath(workspace.path, document.path)}
            external={document.external}
            autoFocus={focusDocumentPath === document.path}
            onAutoFocus={() => setFocusDocumentPath((current) =>
              current === document.path ? null : current
            )}
            imageBaseUrl={new URL(
              '.',
              getFileUrl(document.external || !workspace
                ? document.path
                : getWorkspaceFilePath(workspace.path, document.path))
            ).href}
          />
        ) : (
          <div className="pane-empty">Choisis un fichier ouvert pour ce panneau.</div>
        )}
      </section>
    )
  }

  const renderedPanePaths: [string | null, string | null] = [
    splitPaths[0] ?? activePath,
    splitPaths[1]
  ]

  return (
    <main
      className="app-shell"
      onDragEnter={(event) => {
        if (Array.from(event.dataTransfer.types).includes('Files')) setFileDragOver(true)
      }}
      onDragOver={(event) => {
        if (Array.from(event.dataTransfer.types).includes('Files')) {
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
          setFileDragOver(true)
        }
      }}
      onDragLeave={(event) => {
        const nextTarget = event.relatedTarget
        if (!(nextTarget instanceof Node) || !event.currentTarget.contains(nextTarget)) {
          setFileDragOver(false)
        }
      }}
      onDrop={(event) => {
        if (!Array.from(event.dataTransfer.types).includes('Files')) return
        event.preventDefault()
        setFileDragOver(false)
      }}
    >
      <header className="topbar">
        <div className="brand" ref={brandRef}>
          <button
            className="brand-logo-button"
            type="button"
            aria-label="Personnaliser la couleur du logo"
            aria-expanded={brandColorPickerOpen}
            title="Personnaliser la couleur du logo"
            onClick={() => setBrandColorPickerOpen((open) => !open)}
          >
            <LogoMark className="brand-mark" />
          </button>
          <span>Plumelier</span>
          {brandColorPickerOpen && (
            <div className="brand-color-panel" role="dialog" aria-label="Personnaliser le logo">
              <button
                className="brand-color-close"
                type="button"
                aria-label="Fermer"
                onClick={() => setBrandColorPickerOpen(false)}
              >×</button>
              <label htmlFor="brand-color">Couleur du logo</label>
              <input
                id="brand-color"
                type="color"
                value={brandColor}
                onChange={(event) => setBrandColor(event.target.value)}
              />
              <button
                className="brand-color-reset"
                type="button"
                onClick={() => setBrandColor(defaultBrandColor)}
              >Réinitialiser</button>
            </div>
          )}
        </div>
        <AppMenu
          hasWorkspace={Boolean(workspace)}
          hasDocument={Boolean(activeDocument)}
          moveMode={moveMode}
          onNewFile={() => openCreateEntry('file')}
          onNewFolder={() => openCreateEntry('directory')}
          onOpenFile={() => void openMarkdownFile()}
          onOpenFolder={() => void openWorkspace()}
          onMarkdownHelp={() => setMarkdownHelpOpen(true)}
          onOpenRecent={(filePath) => void openDroppedMarkdownFileRef.current(filePath)}
          onTemplates={openTemplateManager}
          onToggleMoveMode={() => {
            setMoveMode((current) => !current)
            setDraggedEntry(null)
          }}
          onPrint={printDocument}
          onPresent={() => setPresenting(true)}
          onExport={(format) => void exportDocument(format)}
          onPublishWordPress={() => void publishWordpressDraft()}
          onWordPressSettings={() => void openWordpressSettings()}
        />
        <div className="document-title">
          {passwordVaultOpen ? (
            <>
              <Icon name="lock" />
              <span className="document-title-name">Coffre de mots de passe</span>
            </>
          ) : activeDocument ? (
            <>
              <Icon name="file" />
              <span className="document-title-name">{activeDocument.path.split(/[\\/]/).at(-1)}</span>
              <button
                type="button"
                className={`save-status ${
                  activeDocument.content === activeDocument.savedContent
                    ? 'saved'
                    : saveStates[activeDocument.path] ?? 'pending'
                }`}
                onClick={() => void saveFile()}
                disabled={
                  activeDocument.content === activeDocument.savedContent ||
                  saveStates[activeDocument.path] === 'saving' ||
                  saveStates[activeDocument.path] === 'conflict'
                }
                title={
                  saveStates[activeDocument.path] === 'error'
                    ? 'Échec de la sauvegarde — cliquer pour réessayer'
                    : 'Enregistrement automatique après une courte pause (Ctrl S pour enregistrer maintenant)'
                }
              >
                {activeDocument.content === activeDocument.savedContent
                  ? <><Icon name="check" /> Enregistré</>
                  : saveStates[activeDocument.path] === 'saving'
                    ? <><span className="save-status-dot" aria-hidden="true" /> Enregistrement…</>
                    : saveStates[activeDocument.path] === 'error'
                      ? <>Échec — Réessayer</>
                      : saveStates[activeDocument.path] === 'conflict'
                        ? <>Conflit externe</>
                        : <>En attente…</>}
              </button>
            </>
          ) : (
            <span className="document-title-name">Aucun document ouvert</span>
          )}
        </div>
        <button
          type="button"
          className="theme-toggle"
          onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')}
          aria-label={`Activer le mode ${theme === 'dark' ? 'clair' : 'sombre'}`}
          aria-pressed={theme === 'dark'}
          title={`Activer le mode ${theme === 'dark' ? 'clair' : 'sombre'}`}
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
        </button>
      </header>

      <div className="workspace">
        <aside className="sidebar">
          <div className="sidebar-heading">
            <span
              className={dropTarget === '.'
                ? 'root-name-drop-target'
                : moveMode ? 'root-name-move-target' : ''}
              onDragOver={(event) => {
                if (draggedEntry) {
                  event.preventDefault()
                  setDropTarget('.')
                }
              }}
              onDragLeave={() => setDropTarget(null)}
              onDrop={(event) => handleDrop(event, '.')}
              onClick={() => {
                if (moveMode && draggedEntry) void moveEntry(draggedEntry, '.')
              }}
              title={workspace?.path}
            >
              <Icon name="folder" />
              <span className="sidebar-workspace-name">{workspace?.name ?? 'Explorateur'}</span>
            </span>
            {workspace && (
              <span className="sidebar-actions">
                <button type="button" onClick={() => openCreateEntry('file')} title="Nouveau fichier" aria-label="Nouveau fichier">
                  <Icon name="filePlus" />
                </button>
                <button type="button" onClick={() => openCreateEntry('directory')} title="Nouveau dossier" aria-label="Nouveau dossier">
                  <Icon name="folderPlus" />
                </button>
              </span>
            )}
          </div>
          <div className="sidebar-vault">
            <button
              type="button"
              className={`sidebar-vault-button ${passwordVaultOpen ? 'selected' : ''}`}
              aria-current={passwordVaultOpen ? 'page' : undefined}
              onClick={() => void togglePasswordVault()}
            >
              <Icon name="lock" />
              <span>Coffre de mots de passe</span>
            </button>
          </div>
          {workspace ? (
            <>
              <div className="workspace-search">
                <div className="workspace-search-input">
                  <Icon name="search" />
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="Rechercher…"
                    aria-label="Rechercher dans les notes du dossier"
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <kbd>Ctrl+⇧F</kbd>
                </div>
                {searchQuery.trim() && (
                  <p className="search-status" aria-live="polite">
                    {searchLoading
                      ? 'Recherche…'
                      : searchError
                        ? searchError
                        : `${searchResults.length} fichier${searchResults.length === 1 ? '' : 's'} trouvé${
                            searchResults.length === 1 ? '' : 's'
                          }`}
                  </p>
                )}
              </div>
              {moveMode && (
                <div className="move-help">
                  <span>
                    {draggedEntry
                      ? `« ${draggedEntry.name} » : clique sur un dossier de destination.`
                      : 'Clique sur le fichier ou dossier à déplacer.'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setMoveMode(false)
                      setDraggedEntry(null)
                    }}
                  >Terminer</button>
                </div>
              )}
              <div className="file-list">
                {!searchQuery.trim() && parentDirectory && (
                  <button
                    className={`file-entry directory-entry ${dropTarget === parentDirectory ? 'drop-target' : ''}`}
                    onClick={() => {
                      if (moveMode && draggedEntry) void moveEntry(draggedEntry, parentDirectory)
                      else void loadDirectory(parentDirectory)
                    }}
                    onDragOver={(event) => {
                      if (draggedEntry) {
                        event.preventDefault()
                        setDropTarget(parentDirectory)
                      }
                    }}
                    onDragLeave={() => setDropTarget(null)}
                    onDrop={(event) => handleDrop(event, parentDirectory)}
                  >
                    <Icon name="parent" /> ..
                  </button>
                )}
                {(searchQuery.trim() ? searchResults : entries).map((entry) => (
                  <button
                    className={`file-entry ${entry.kind === 'directory' ? 'directory-entry' : ''} ${
                      !moveMode && activePath === entry.path ? 'selected' : ''
                    } ${moveMode && draggedEntry?.path === entry.path ? 'move-source' : ''} ${
                      dropTarget === entry.path ? 'drop-target' : ''
                    }`}
                    key={entry.path}
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = 'move'
                      event.dataTransfer.setData('text/plain', entry.path)
                      setDraggedEntry(entry)
                    }}
                    onDragEnd={() => {
                      setDraggedEntry(null)
                      setDropTarget(null)
                    }}
                    onDragOver={(event) => {
                      if (draggedEntry && entry.kind === 'directory') {
                        event.preventDefault()
                        setDropTarget(entry.path)
                      }
                    }}
                    onDragLeave={() => setDropTarget(null)}
                    onDrop={(event) => {
                      if (entry.kind === 'directory') handleDrop(event, entry.path)
                    }}
                    onClick={() => clickEntry(entry)}
                    onContextMenu={(event) => showFileContextMenu(event, entry)}
                    title={entry.path}
                  >
                    <Icon name={entry.kind === 'directory' ? 'folder' : 'file'} />
                    <span className="file-entry-name">{entry.name}</span>
                    {searchQuery.trim() && (
                      <span className="search-result-path">{entry.path}</span>
                    )}
                  </button>
                ))}
                {searchQuery.trim()
                  ? !searchLoading && !searchError && searchResults.length === 0 &&
                    <p className="empty-folder">Aucun fichier trouvé</p>
                  : entries.length === 0 && <p className="empty-folder">Dossier vide</p>}
              </div>
            </>
          ) : (
            <div className="welcome-sidebar">
              <p>Ouvre un dossier pour parcourir et organiser tes notes Markdown ici.</p>
            </div>
          )}
        </aside>

        <section className={`editor-area ${splitView ? 'split-editor-area' : ''}`}>
          {passwordVaultOpen ? (
            <PasswordVault />
          ) : documents.length > 0 ? (
            <div className="documents-workspace">
              <div className="document-tabs" role="tablist" aria-label="Fichiers ouverts">
                {documents.map((document) => {
                  const name = document.path.split(/[\\/]/).at(-1) ?? document.path
                  const modified = document.content !== document.savedContent
                  return (
                    <div className={`document-tab ${activePath === document.path ? 'active' : ''}`} key={document.path}>
                      <button
                        role="tab"
                        aria-selected={activePath === document.path}
                        title={document.path}
                        onClick={() => void (async () => {
                          if (!(await activateDocument(document.path)) || !splitView) return
                          setSplitPaths([document.path, splitPaths[1] === document.path ? splitPaths[0] : splitPaths[1]])
                        })()}
                      >
                        {name}{modified && <span className="tab-dirty">●</span>}
                      </button>
                      <button className="tab-close" title={`Fermer ${name}`} aria-label={`Fermer ${name}`} onClick={() => void closeDocument(document.path)}>
                        <Icon name="close" />
                      </button>
                    </div>
                  )
                })}
                {documents.length > 1 && (
                  <button
                    type="button"
                    className="close-other-tabs"
                    aria-label="Fermer tous les autres onglets"
                    title="Fermer tous les autres onglets"
                    onClick={() => void closeOtherDocuments()}
                  >
                    Fermer les autres
                  </button>
                )}
                <button
                  type="button"
                  className={`split-toggle ${splitView ? 'selected' : ''}`}
                  aria-pressed={splitView}
                  onClick={toggleSplitView}
                  title={splitView ? 'Revenir à un seul document' : 'Afficher deux documents côte à côte'}
                >
                  <Icon name="split" />
                  {splitView ? 'Vue unique' : 'Côte à côte'}
                </button>
              </div>
              <div className={`document-panes ${splitView ? 'two-document-panes' : ''}`}>
                {splitView
                  ? renderedPanePaths.map((path, index) => renderEditorPane(path, index as 0 | 1))
                  : renderEditorPane(activePath)}
              </div>
            </div>
          ) : (
            <div className="empty-state">
              <LogoMark className="empty-icon" />
              <h1>Ton espace d’écriture</h1>
              <p>Écris directement dans le rendu final, puis exporte en PDF, Word ou e-mail.</p>
              <div className="empty-actions">
                {workspace ? (
                  <button type="button" className="empty-action" onClick={() => openCreateEntry('file')}>
                    <Icon name="filePlus" />
                    <strong>Nouveau fichier</strong>
                    <span>dans {workspace.name}</span>
                  </button>
                ) : (
                  <button type="button" className="empty-action" onClick={() => void openWorkspace()}>
                    <Icon name="folderOpen" />
                    <strong>Ouvrir un dossier</strong>
                    <span>pour parcourir tes notes</span>
                  </button>
                )}
                <button type="button" className="empty-action" onClick={() => void openMarkdownFile()}>
                  <Icon name="fileOpen" />
                  <strong>Ouvrir un fichier</strong>
                  <span>Markdown (.md)</span>
                </button>
              </div>
              <p className="feature-hint">Édition visuelle · diagrammes Mermaid · colonnes · modèles</p>
            </div>
          )}
          {error && <div className="error-banner" role="alert">{error}</div>}
          {activeDocument && saveStates[activeDocument.path] === 'conflict' && (
            <div className="save-conflict-banner" role="alert">
              <span>
                Ce fichier a été modifié ailleurs. Tes changements ne sont pas écrasés.
              </span>
              <div>
                <button type="button" onClick={() => void reloadConflictedDocument(activeDocument.path)}>
                  Recharger le fichier
                </button>
                <button
                  type="button"
                  className="save-conflict-overwrite"
                  onClick={() => void saveFile(activeDocument.path, true)}
                >
                  Écraser avec mes changements
                </button>
                <button
                  type="button"
                  onClick={() => void closeDocument(activeDocument.path, true)}
                >
                  Garder la copie et fermer
                </button>
              </div>
            </div>
          )}
          {wordpressSuccess && (
            <div className="success-banner" role="status">
              Brouillon « {wordpressSuccess.title} » créé sur WordPress : {wordpressSuccess.url}
            </div>
          )}
        </section>
      </div>
      {fileDragOver && (
        <div className="file-drop-overlay" role="status">
          Dépose un fichier Markdown (.md) pour l’ouvrir
        </div>
      )}
      {fileContextMenu && (
        <div
          className="file-context-menu"
          role="menu"
          style={{ left: fileContextMenu.x, top: fileContextMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button role="menuitem" onClick={() => openRenameEntry(fileContextMenu.entry)}>
            <span aria-hidden="true">✎</span> Renommer
          </button>
          <button role="menuitem" onClick={() => void revealEntry(fileContextMenu.entry)}>
            <span aria-hidden="true">↗</span> Afficher dans l’explorateur
          </button>
          {fileContextMenu.entry.kind === 'file' && (
            <>
              <button
                role="menuitem"
                onClick={() => void duplicateEntry(fileContextMenu.entry)}
              >
                <span aria-hidden="true">▢</span> Dupliquer
              </button>
              {fileContextMenu.entry.name.toLowerCase().endsWith('.md') && (
                <button
                  role="menuitem"
                  onClick={() => void createTemplateFromFile(fileContextMenu.entry)}
                >
                  <span aria-hidden="true">◇</span> Créer un modèle depuis ce fichier
                </button>
              )}
            </>
          )}
          <div className="context-menu-divider" />
          <button
            className="file-context-menu-delete"
            role="menuitem"
            onClick={() => void deleteEntry(fileContextMenu.entry)}
          >
            <span aria-hidden="true">⌫</span> Supprimer
          </button>
        </div>
      )}
      <footer className="statusbar">
        <span>{workspace?.name ?? 'Aucun espace ouvert'}</span>
        <span>
          {activeDocument
            ? `${activeDocument.content.length} caractères${activeDocument.content !== activeDocument.savedContent ? ' · Modifié' : ''}`
            : 'Markdown'}
          {splitView && ' · Vue côte à côte'}
        </span>
        <a href="mailto:fred@lagage.fr" title="Plumelier — Licence MIT">
          © 2026 Fred · MIT
        </a>
      </footer>
      {newEntryKind && (
        <div
          className="create-entry-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeCreateEntry()
          }}
        >
          <form
            className="create-entry-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-entry-title"
            onSubmit={(event) => void createEntry(event)}
          >
            <h2 id="create-entry-title">
              {newEntryKind === 'file' ? 'Créer un fichier Markdown' : 'Créer un dossier'}
            </h2>
            <label htmlFor="create-entry-name">
              {newEntryKind === 'file' ? 'Nom du fichier' : 'Nom du dossier'}
            </label>
            <input
              id="create-entry-name"
              autoFocus
              value={newEntryName}
              onChange={(event) => setNewEntryName(event.target.value)}
              placeholder={newEntryKind === 'file' ? 'ex. notes.md' : 'ex. projets'}
              aria-describedby={createEntryError ? 'create-entry-error' : undefined}
              aria-invalid={Boolean(createEntryError)}
              disabled={creatingEntry}
            />
            {newEntryKind === 'file' && templates.length > 0 && (
              <>
                <label htmlFor="create-entry-template">Partir d’un modèle</label>
                <select
                  id="create-entry-template"
                  value={selectedTemplateId}
                  onChange={(event) => setSelectedTemplateId(event.target.value)}
                  disabled={creatingEntry}
                >
                  <option value="">Aucun modèle (fichier vide)</option>
                  {templates.map((template) => (
                    <option key={template.id} value={template.id}>{template.name}</option>
                  ))}
                </select>
              </>
            )}
            {newEntryKind === 'file' && (
              <p className="create-entry-hint">L’extension .md sera ajoutée si elle est absente.</p>
            )}
            {createEntryError && (
              <p className="create-entry-error" id="create-entry-error" role="alert">
                {createEntryError}
              </p>
            )}
            <div className="create-entry-actions">
              <button type="button" onClick={closeCreateEntry} disabled={creatingEntry}>
                Annuler
              </button>
              <button className="primary" type="submit" disabled={creatingEntry}>
                {creatingEntry ? 'Création…' : 'Créer'}
              </button>
            </div>
          </form>
        </div>
      )}
      {wordpressSettingsOpen && (
        <div
          className="create-entry-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !savingWordpressSettings) {
              setWordpressSettingsOpen(false)
            }
          }}
        >
          <form
            className="create-entry-dialog wordpress-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="wordpress-settings-title"
            onSubmit={(event) => void saveWordpressSettings(event)}
          >
            <h2 id="wordpress-settings-title">Connexion à WordPress</h2>
            <label htmlFor="wordpress-site-url">Adresse du site</label>
            <input
              id="wordpress-site-url"
              type="url"
              autoFocus
              required
              value={wordpressSiteUrl}
              onChange={(event) => setWordpressSiteUrl(event.target.value)}
              placeholder="https://mon-site.fr"
              disabled={savingWordpressSettings}
            />
            <label htmlFor="wordpress-username">Nom d’utilisateur</label>
            <input
              id="wordpress-username"
              autoComplete="username"
              required
              value={wordpressUsername}
              onChange={(event) => setWordpressUsername(event.target.value)}
              disabled={savingWordpressSettings}
            />
            <label htmlFor="wordpress-app-password">Mot de passe d’application</label>
            <input
              id="wordpress-app-password"
              type="password"
              autoComplete="new-password"
              value={wordpressPassword}
              onChange={(event) => setWordpressPassword(event.target.value)}
              placeholder={wordpressConfigured ? 'Laisser vide pour conserver le mot de passe actuel' : ''}
              required={!wordpressConfigured}
              disabled={savingWordpressSettings}
            />
            <p className="create-entry-hint">
              Crée ce mot de passe dans ton profil WordPress, sous « Mots de passe d’application ».
              Il est stocké de manière chiffrée sur cet appareil.
            </p>
            {wordpressSettingsError && (
              <p className="create-entry-error" role="alert">{wordpressSettingsError}</p>
            )}
            <div className="create-entry-actions">
              <button
                type="button"
                onClick={() => setWordpressSettingsOpen(false)}
                disabled={savingWordpressSettings}
              >
                Annuler
              </button>
              <button className="primary" type="submit" disabled={savingWordpressSettings}>
                {savingWordpressSettings ? 'Vérification…' : 'Vérifier et enregistrer'}
              </button>
            </div>
          </form>
        </div>
      )}
      {templateManagerOpen && (
        <div
          className="create-entry-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setTemplateManagerOpen(false)
          }}
        >
          <section
            className="create-entry-dialog template-manager-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="template-manager-title"
          >
            <h2 id="template-manager-title">Modèles Markdown</h2>
            <p className="create-entry-hint">
              Ces modèles sont disponibles dans tous tes espaces de travail.
            </p>
            {templates.length > 0 ? (
              <ul className="template-list">
                {templates.map((template) => (
                  <li key={template.id}>
                    <span>{template.name}</span>
                    <button
                      type="button"
                      aria-label={`Supprimer le modèle ${template.name}`}
                      onClick={() => void deleteTemplate(template)}
                    >Supprimer</button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty-folder">Aucun modèle créé pour le moment.</p>
            )}
            {templateError && <p className="create-entry-error" role="alert">{templateError}</p>}
            <div className="create-entry-actions">
              <button type="button" onClick={() => setTemplateManagerOpen(false)}>Fermer</button>
              <button className="primary" type="button" onClick={openNewTemplate}>Nouveau modèle</button>
            </div>
          </section>
        </div>
      )}
      {templateDraft && (
        <div
          className="create-entry-backdrop template-editor-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !savingTemplate) setTemplateDraft(null)
          }}
        >
          <form
            className="create-entry-dialog template-editor-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="template-editor-title"
            onSubmit={(event) => void saveTemplate(event)}
          >
            <h2 id="template-editor-title">Créer un modèle Markdown</h2>
            <label htmlFor="template-name">Nom du modèle</label>
            <input
              id="template-name"
              autoFocus
              value={templateDraft.name}
              onChange={(event) => setTemplateDraft((current) =>
                current ? { ...current, name: event.target.value } : current
              )}
              placeholder="ex. Compte rendu"
              disabled={savingTemplate}
              required
            />
            <label htmlFor="template-content">Contenu Markdown</label>
            <textarea
              id="template-content"
              className="template-content-input"
              value={templateDraft.content}
              onChange={(event) => setTemplateDraft((current) =>
                current ? { ...current, content: event.target.value } : current
              )}
              disabled={savingTemplate}
            />
            {templateError && <p className="create-entry-error" role="alert">{templateError}</p>}
            <div className="create-entry-actions">
              <button type="button" onClick={() => setTemplateDraft(null)} disabled={savingTemplate}>
                Annuler
              </button>
              <button className="primary" type="submit" disabled={savingTemplate}>
                {savingTemplate ? 'Enregistrement…' : 'Enregistrer le modèle'}
              </button>
            </div>
          </form>
        </div>
      )}
      {renameDraft && (
        <div
          className="create-entry-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !renamingEntry) setRenameDraft(null)
          }}
        >
          <form
            className="create-entry-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="rename-entry-title"
            onSubmit={(event) => void renameEntry(event)}
          >
            <h2 id="rename-entry-title">
              Renommer {renameDraft.entry.kind === 'directory' ? 'le dossier' : 'le fichier'}
            </h2>
            <label htmlFor="rename-entry-name">Nouveau nom</label>
            <input
              id="rename-entry-name"
              autoFocus
              value={renameDraft.name}
              onChange={(event) => setRenameDraft((current) =>
                current ? { ...current, name: event.target.value } : current
              )}
              aria-describedby={renameEntryError ? 'rename-entry-error' : undefined}
              aria-invalid={Boolean(renameEntryError)}
              disabled={renamingEntry}
            />
            {renameEntryError && (
              <p className="create-entry-error" id="rename-entry-error" role="alert">
                {renameEntryError}
              </p>
            )}
            <div className="create-entry-actions">
              <button
                type="button"
                onClick={() => setRenameDraft(null)}
                disabled={renamingEntry}
              >Annuler</button>
              <button className="primary" type="submit" disabled={renamingEntry}>
                {renamingEntry ? 'Renommage…' : 'Renommer'}
              </button>
            </div>
          </form>
        </div>
      )}
      {recoveryPrompt && (
        <div className="create-entry-backdrop recovery-backdrop">
          <section
            className="create-entry-dialog recovery-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="recovery-title"
            aria-describedby="recovery-description"
          >
            <h2 id="recovery-title">Récupérer une version précédente ?</h2>
            <p id="recovery-description">
              Plumelier a retrouvé des modifications non enregistrées pour
              « {recoveryPrompt.path.split(/[\\/]/).at(-1)} ».
              Veux-tu restaurer cette version ou l’ignorer ?
            </p>
            <div className="create-entry-actions">
              <button type="button" onClick={discardRecoveryDraft}>Ignorer</button>
              <button className="primary" type="button" onClick={restoreRecoveryDraft}>
                Restaurer la version
              </button>
            </div>
          </section>
        </div>
      )}
      {presenting && activeDocument && (
        <Presentation markdown={activeDocument.content} onClose={() => setPresenting(false)} />
      )}
      {markdownHelpOpen && <MarkdownHelp onClose={() => setMarkdownHelpOpen(false)} />}
    </main>
  )
}
