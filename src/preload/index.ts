import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { ExportDiagram } from '../shared/exportDiagrams'

contextBridge.exposeInMainWorld('workspace', {
  select: () => ipcRenderer.invoke('workspace:select'),
  openFile: () => ipcRenderer.invoke('workspace:open-file'),
  openDroppedFile: (filePath: string) =>
    ipcRenderer.invoke('workspace:open-dropped-file', filePath),
  writeExternal: (
    filePath: string,
    content: string,
    expectedContent: string,
    overwrite = false
  ) =>
    ipcRenderer.invoke('workspace:write-external', filePath, content, expectedContent, overwrite) as
    Promise<boolean>,
  onOpenFile: (callback: () => void) => {
    const listener = () => callback()
    ipcRenderer.on('menu:open-file', listener)
    return () => ipcRenderer.removeListener('menu:open-file', listener)
  },
  onPrintDocument: (callback: () => void) => {
    const listener = () => callback()
    ipcRenderer.on('menu:print-document', listener)
    return () => ipcRenderer.removeListener('menu:print-document', listener)
  },
  exportDocument: (
    format: 'pdf' | 'docx' | 'eml',
    markdown: string,
    markdownPath: string,
    diagrams: ExportDiagram[]
  ) =>
    ipcRenderer.invoke('document:export', format, markdown, markdownPath, diagrams) as
    Promise<string | null>,
  onExportDocument: (callback: (format: 'pdf' | 'docx' | 'eml') => void) => {
    const listener = (_event: Electron.IpcRendererEvent, format: 'pdf' | 'docx' | 'eml') => callback(format)
    ipcRenderer.on('menu:export-document', listener)
    return () => ipcRenderer.removeListener('menu:export-document', listener)
  },
  onWordPressSettings: (callback: () => void) => {
    const listener = () => callback()
    ipcRenderer.on('menu:wordpress-settings', listener)
    return () => ipcRenderer.removeListener('menu:wordpress-settings', listener)
  },
  onWordPressPublish: (callback: () => void) => {
    const listener = () => callback()
    ipcRenderer.on('menu:wordpress-publish', listener)
    return () => ipcRenderer.removeListener('menu:wordpress-publish', listener)
  },
  getWordPressSettings: () =>
    ipcRenderer.invoke('wordpress:get-settings') as Promise<WordPressSettingsSummary>,
  saveWordPressSettings: (siteUrl: string, username: string, password: string) =>
    ipcRenderer.invoke('wordpress:save-settings', siteUrl, username, password) as
    Promise<WordPressSettingsSummary>,
  publishWordPressDraft: (markdown: string, markdownPath: string, diagrams: ExportDiagram[]) =>
    ipcRenderer.invoke('wordpress:publish-draft', markdown, markdownPath, diagrams) as
    Promise<{ title: string; url: string }>,
  takePendingFiles: () => ipcRenderer.invoke('workspace:take-pending-files') as Promise<string[]>,
  recentFiles: () => ipcRenderer.invoke('workspace:recent-files') as Promise<string[]>,
  clearRecentFiles: () => ipcRenderer.invoke('workspace:clear-recent-files') as Promise<void>,
  savePastedImage: (markdownPath: string, external: boolean, mimeType: string, data: Uint8Array) =>
    ipcRenderer.invoke('workspace:save-pasted-image', markdownPath, external, mimeType, data) as
    Promise<{ name: string; relativePath: string }>,
  onFilesOpened: (callback: () => void) => {
    const listener = () => callback()
    ipcRenderer.on('files:pending', listener)
    return () => ipcRenderer.removeListener('files:pending', listener)
  },
  selectImage: (markdownPath: string, external: boolean) =>
    ipcRenderer.invoke('workspace:select-image', markdownPath, external) as Promise<{
      name: string
      relativePath: string
    } | null>,
  onFilesDropped: (callback: (filePaths: string[]) => void) => {
    const listener = (event: DragEvent) => {
      const filePaths = Array.from(event.dataTransfer?.files ?? [])
        .map((file) => webUtils.getPathForFile(file))
      if (filePaths.length > 0) callback(filePaths)
    }
    window.addEventListener('drop', listener)
    return () => window.removeEventListener('drop', listener)
  },
  restore: () => ipcRenderer.invoke('workspace:restore'),
  rememberDirectory: (directory: string) =>
    ipcRenderer.invoke('workspace:remember-directory', directory),
  list: (directory: string) => ipcRenderer.invoke('workspace:list', directory),
  search: (directory: string, query: string) =>
    ipcRenderer.invoke('workspace:search', directory, query),
  read: (filePath: string) => ipcRenderer.invoke('workspace:read', filePath),
  write: (filePath: string, content: string, expectedContent: string, overwrite = false) =>
    ipcRenderer.invoke('workspace:write', filePath, content, expectedContent, overwrite) as
    Promise<boolean>,
  create: (directory: string, name: string, kind: 'file' | 'directory', content = '') =>
    ipcRenderer.invoke('workspace:create', directory, name, kind, content),
  move: (sourcePath: string, destinationDirectory: string) =>
    ipcRenderer.invoke('workspace:move', sourcePath, destinationDirectory),
  rename: (sourcePath: string, newName: string) =>
    ipcRenderer.invoke('workspace:rename', sourcePath, newName),
  duplicate: (sourcePath: string) =>
    ipcRenderer.invoke('workspace:duplicate', sourcePath),
  reveal: (targetPath: string) => ipcRenderer.invoke('workspace:reveal', targetPath),
  delete: (targetPath: string) => ipcRenderer.invoke('workspace:delete', targetPath),
  listTemplates: () => ipcRenderer.invoke('templates:list'),
  createTemplate: (name: string, content: string) =>
    ipcRenderer.invoke('templates:create', name, content),
  deleteTemplate: (id: string) => ipcRenderer.invoke('templates:delete', id),
  passwordVaultStatus: () =>
    ipcRenderer.invoke('password-vault:status') as Promise<{ initialized: boolean; shared: boolean; path: string }>,
  passwordVaultOpenShared: () =>
    ipcRenderer.invoke('password-vault:open-shared') as Promise<boolean>,
  passwordVaultShareCopy: () =>
    ipcRenderer.invoke('password-vault:share-copy') as Promise<boolean>,
  passwordVaultUseLocal: () =>
    ipcRenderer.invoke('password-vault:use-local') as Promise<void>,
  passwordVaultConflicts: () =>
    ipcRenderer.invoke('password-vault:conflicts') as Promise<VaultConflictVersion[]>,
  passwordVaultHistory: () =>
    ipcRenderer.invoke('password-vault:history') as Promise<VaultConflictVersion[]>,
  passwordVaultResolveConflict: (id: string, heads: string[]) =>
    ipcRenderer.invoke('password-vault:resolve-conflict', id, heads) as Promise<void>,
  passwordVaultInitialize: (masterPassword: string) =>
    ipcRenderer.invoke('password-vault:initialize', masterPassword) as Promise<void>,
  passwordVaultUnlock: (masterPassword: string) =>
    ipcRenderer.invoke('password-vault:unlock', masterPassword) as Promise<void>,
  passwordVaultReset: (masterPassword: string) =>
    ipcRenderer.invoke('password-vault:reset', masterPassword) as Promise<void>,
  passwordVaultLock: () =>
    ipcRenderer.invoke('password-vault:lock') as Promise<void>,
  passwordVaultList: () =>
    ipcRenderer.invoke('password-vault:list') as Promise<PasswordVaultEntry[]>,
  passwordVaultSave: (entry: Omit<PasswordVaultEntry, 'id'> & { id?: string }) =>
    ipcRenderer.invoke('password-vault:save', entry) as Promise<PasswordVaultEntry[]>,
  passwordVaultDelete: (id: string) =>
    ipcRenderer.invoke('password-vault:delete', id) as Promise<PasswordVaultEntry[]>,
  passwordVaultListNotes: () =>
    ipcRenderer.invoke('password-vault:list-notes') as Promise<PasswordVaultNote[]>,
  passwordVaultSaveNote: (note: Omit<PasswordVaultNote, 'id'> & { id?: string }) =>
    ipcRenderer.invoke('password-vault:save-note', note) as Promise<PasswordVaultNote[]>,
  passwordVaultDeleteNote: (id: string) =>
    ipcRenderer.invoke('password-vault:delete-note', id) as Promise<PasswordVaultNote[]>
})
