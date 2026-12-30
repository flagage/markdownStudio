# Plumelier

A TypeScript desktop Markdown editor with a file explorer, live editing,
preview, and Mermaid diagram rendering.

## Getting started

Requirement: Node.js 26 LTS or later.

```sh
npm install
npm run dev
```

## Tests

Run the automated test suite with:

```sh
npm test
```

GitHub Actions runs the tests and production build on pushes and pull requests.

## Features

- Open a local folder and navigate its subfolders.
- Open a `.md` file directly from the File menu or by dragging it into the application.
- Open `.md` files from the desktop by associating them with Plumelier.
- Browse files and folders sorted alphabetically.
- Search whole words in Markdown notes recursively from the current folder. In an open note, use `Ctrl+F` / `Cmd+F` to search and navigate occurrences; use `Ctrl+Shift+F` / `Cmd+Shift+F` to focus the workspace search.
- Move files and folders by dragging and dropping, or by clicking “Move” and then the destination.
- Rename a file or folder from its context menu (right-click).
- Keep multiple notes open in tabs, close all tabs except the active one, and view two documents side by side.
- Create folders and `.md` files.
- Create Markdown templates, manage them from the explorer, or turn an existing file into a template using its context menu (right-click). Templates are available in all workspaces and can be used when creating a file.
- Store account names, passwords, URLs, and notes in the password vault, or create private Markdown notes inside the encrypted vault. The vault is encrypted locally with a master phrase and must be unlocked again after the application closes; the master phrase cannot be recovered. If it is forgotten, the local vault can be reset with a confirmation to create an empty vault with a new master phrase.
- Share a vault between your own machines via an already-synchronized folder: unlock the local vault, choose **Créer une copie partagée**, and select the synchronized parent folder. On each other machine choose **Ouvrir un coffre partagé**, select the resulting `Plumelier-coffre` folder and unlock it with the same master phrase. The local vault remains unchanged and is not synchronized with the shared copy. Passwords and secret notes are included.
- Wait for synchronization to finish before using the shared vault on another machine. Versions are stored as separate encrypted files, and visible conflicting versions must be compared and resolved manually; selecting one does not merge the others, which remain encrypted and can be consulted from **Historique** after unlocking. Old versions retain deleted or changed secrets. Offline or delayed synchronization can hide newer versions temporarily, so conflict detection cannot guarantee that no concurrent edits occur. If a cloud provider creates its own conflict file, resolve it in the synchronization service before reopening the vault. Back up the entire shared folder and never delete individual version files; losing the master phrase makes all versions inaccessible.
- Save edits automatically after a short pause, or immediately with `Ctrl+S` /
  `Cmd+S`. Recover drafts after an unexpected close and choose whether to reload
  or overwrite when a file changes outside Plumelier.
- Print the active note with `Ctrl+P` or `Cmd+P`, from the File menu or toolbar.
- Present the active note as a continuous, scrollable full-screen document with `F5`; press `Escape` or click **Quitter** to exit.
- Customize the Plumelier logo color by clicking the logo; the choice is saved on this device.
- Write directly in a formatted view, with a toolbar for headings, bold, italics, lists, quotes, and code blocks.
- Insert PNG, JPEG, GIF, WebP, or BMP images from the editor toolbar; images are copied beside the Markdown document and referenced with a relative link, then displayed inline.
- Switch between visual editing and raw Markdown at any time.
- Open **Aide Markdown** from the application menu for syntax examples and a list of features supported by the visual editor.
- Use emoji shortcodes such as `:joy:` in Markdown; they render as emoji in the visual editor. Footnotes, heading IDs, definition lists, highlighting, subscripts, and superscripts are not currently rendered visually.
- Activate **Apprentissage** in the writing toolbar for a fully local French writing assistant. It suggests visible corrections for common spelling, grammar, conjugation, agreement, capitalization, and punctuation mistakes, and explains the rule in simple terms. Corrections are applied only after confirmation; no document text is sent outside the application.
- Insert one of the available Mermaid templates at the cursor from the context menu (right-click).
- Edit Mermaid diagrams in the document and switch their blocks between preview and code.
- Render Mermaid `xychart-beta` charts even when series have different lengths: rendering is limited to categories with a value in every series, and skipped points are reported.
- Work with images, Markdown tables, and task lists whose checkboxes appear on the same line.
- Insert two editable text columns from the formatting toolbar; they are saved in Markdown and included in exports. In raw Markdown, the syntax is:

  ```md
  ::: columns
  ::: column
  Texte de gauche
  ::: column
  Texte de droite
  :::
  ```

## License

Plumelier is distributed under the MIT license. See [LICENSE](./LICENSE).
This permissive license is compatible with Mermaid, which is also distributed
under the MIT license. Third-party dependencies retain their own licenses,
which must be respected when distributing the application.

Copyright (c) 2026 Fred <fred@lagage.fr>

## Installers

Node.js 26 LTS or later is required to build the packages.

- Linux x64: `npm run dist:linux` creates an AppImage and a `.deb` package in `release/`.
- Windows x64: `npm run dist:win` creates an NSIS `.exe` installer in `release/`. To build on Linux, use the GitHub Actions workflow below or a Windows environment.

The manual **Build installers** workflow (Actions → Build installers → Run workflow)
builds the Linux and Windows packages on their respective platforms and
publishes them as downloadable artifacts.

To install the Debian package: `sudo apt install ./release/plumelier-<version>-linux-amd64.deb`.
The AppImage requires FUSE 2. On Debian/Ubuntu, install `libfuse2` (or
`libfuse2t64` on versions that provide it), then run the AppImage without
`sudo`: `./release/plumelier-<version>-linux-x86_64.AppImage`.
If FUSE cannot be installed, the contents can be extracted with
`./release/plumelier-<version>-linux-x86_64.AppImage --appimage-extract`,
then launch the application from the `squashfs-root` directory.
On Windows, run the generated `.exe` file and follow the NSIS installer.
