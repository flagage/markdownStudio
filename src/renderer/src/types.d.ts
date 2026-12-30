declare module '*?raw' {
  const content: string
  export default content
}

declare module 'nspell' {
  interface SpellChecker {
    correct(word: string): boolean
    suggest(word: string): string[]
  }

  export default function nspell(
    aff: string | Uint8Array,
    dic: string | Uint8Array
  ): SpellChecker
}

interface WorkspaceEntry {
  name: string
  path: string
  kind: 'directory' | 'file'
}

interface WorkspaceInfo {
  path: string
  name: string
}

interface UserTemplate {
  id: string
  name: string
  content: string
}

interface RestoredWorkspace {
  workspace: WorkspaceInfo
  directory: string
}

interface WordPressSettingsSummary {
  siteUrl: string
  username: string
  configured: boolean
}

interface PasswordVaultEntry {
  id: string
  service: string
  username: string
  password: string
  url: string
  notes: string
}

interface PasswordVaultNote {
  id: string
  title: string
  content: string
}

interface VaultConflictVersion {
  id: string
  createdAt: string
  entries: PasswordVaultEntry[]
  notes: PasswordVaultNote[]
}

interface Window {
  workspace: {
    select: () => Promise<WorkspaceInfo | null>
    openFile: () => Promise<{ path: string; content: string } | null>
    openDroppedFile: (filePath: string) => Promise<{ path: string; content: string }>
    writeExternal: (
      filePath: string,
      content: string,
      expectedContent: string,
      overwrite?: boolean
    ) => Promise<boolean>
    onOpenFile: (callback: () => void) => () => void
    onPrintDocument: (callback: () => void) => () => void
    exportDocument: (
      format: 'pdf' | 'docx' | 'eml',
      markdown: string,
      markdownPath: string,
      diagrams: import('../../shared/exportDiagrams').ExportDiagram[]
    ) => Promise<string | null>
    onExportDocument: (callback: (format: 'pdf' | 'docx' | 'eml') => void) => () => void
    onWordPressSettings: (callback: () => void) => () => void
    onWordPressPublish: (callback: () => void) => () => void
    getWordPressSettings: () => Promise<WordPressSettingsSummary>
    saveWordPressSettings: (
      siteUrl: string,
      username: string,
      password: string
    ) => Promise<WordPressSettingsSummary>
    publishWordPressDraft: (
      markdown: string,
      markdownPath: string,
      diagrams: import('../../shared/exportDiagrams').ExportDiagram[]
    ) => Promise<{ title: string; url: string }>
    takePendingFiles: () => Promise<string[]>
    recentFiles: () => Promise<string[]>
    clearRecentFiles: () => Promise<void>
    savePastedImage: (
      markdownPath: string,
      external: boolean,
      mimeType: string,
      data: Uint8Array
    ) => Promise<{ name: string; relativePath: string }>
    onFilesOpened: (callback: () => void) => () => void
    selectImage: (
      markdownPath: string,
      external: boolean
    ) => Promise<{ name: string; relativePath: string } | null>
    onFilesDropped: (callback: (filePaths: string[]) => void) => () => void
    restore: () => Promise<RestoredWorkspace | null>
    rememberDirectory: (directory: string) => Promise<void>
    list: (directory: string) => Promise<WorkspaceEntry[]>
    search: (directory: string, query: string) => Promise<WorkspaceEntry[]>
    read: (filePath: string) => Promise<string>
    write: (
      filePath: string,
      content: string,
      expectedContent: string,
      overwrite?: boolean
    ) => Promise<boolean>
    create: (
      directory: string,
      name: string,
      kind: 'file' | 'directory',
      content?: string
    ) => Promise<string | void>
    move: (sourcePath: string, destinationDirectory: string) => Promise<string>
    rename: (sourcePath: string, newName: string) => Promise<string>
    duplicate: (sourcePath: string) => Promise<string>
    reveal: (targetPath: string) => Promise<void>
    delete: (targetPath: string) => Promise<void>
    listTemplates: () => Promise<UserTemplate[]>
    createTemplate: (name: string, content: string) => Promise<UserTemplate[]>
    deleteTemplate: (id: string) => Promise<UserTemplate[]>
    passwordVaultStatus: () => Promise<{ initialized: boolean; shared: boolean; path: string }>
    passwordVaultOpenShared: () => Promise<boolean>
    passwordVaultShareCopy: () => Promise<boolean>
    passwordVaultUseLocal: () => Promise<void>
    passwordVaultConflicts: () => Promise<VaultConflictVersion[]>
    passwordVaultHistory: () => Promise<VaultConflictVersion[]>
    passwordVaultResolveConflict: (id: string, heads: string[]) => Promise<void>
    passwordVaultInitialize: (masterPassword: string) => Promise<void>
    passwordVaultUnlock: (masterPassword: string) => Promise<void>
    passwordVaultReset: (masterPassword: string) => Promise<void>
    passwordVaultLock: () => Promise<void>
    passwordVaultList: () => Promise<PasswordVaultEntry[]>
    passwordVaultSave: (entry: Omit<PasswordVaultEntry, 'id'> & { id?: string }) =>
      Promise<PasswordVaultEntry[]>
    passwordVaultDelete: (id: string) => Promise<PasswordVaultEntry[]>
    passwordVaultListNotes: () => Promise<PasswordVaultNote[]>
    passwordVaultSaveNote: (note: Omit<PasswordVaultNote, 'id'> & { id?: string }) =>
      Promise<PasswordVaultNote[]>
    passwordVaultDeleteNote: (id: string) => Promise<PasswordVaultNote[]>
  }
}
