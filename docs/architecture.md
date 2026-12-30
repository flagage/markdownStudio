# Architecture de Plumelier

Plumelier est une application de bureau Markdown multiplateforme construite avec Electron, React et TypeScript. Elle permet d'éditer, organiser et exporter des documents Markdown, avec prise en charge des diagrammes Mermaid, des tableaux de Kanban, des notes, des modèles et d'une publication WordPress.

## 1. Vue d'ensemble

```mermaid
flowchart LR
    User[Utilisateur] --> UI[Renderer React]
    UI -->|IPC via window.workspace| Bridge[Preload / contextBridge]
    Bridge --> Main[Processus principal Electron]
    Main --> FS[Système de fichiers]
    Main --> OS[Services OS / dialogues / shell]
    Main --> WP[API REST WordPress]
    Main --> Secure[Stockage sécurisé Electron]
    UI --> Storage[localStorage du renderer]
    UI --> Mermaid[Mermaid]
    UI --> Tiptap[Éditeur Tiptap]
```

L'application suit le modèle multiprocessus Electron :

- le **processus principal** possède les privilèges système et expose les capacités via IPC ;
- le **preload** est la seule frontière de type entre le renderer et Electron ;
- le **renderer** contient l'interface React et la logique d'édition ;
- les modules du dossier `src/shared` sont partagés entre plusieurs processus ;
- aucune bibliothèque Node n'est utilisée directement depuis le renderer.

## 2. Conteneurs applicatifs

### Processus principal

Le point d'entrée est [src/main/index.ts](/home/fred/Developpement/markdown-studio/src/main/index.ts).

Ses responsabilités sont :

- créer et gérer les fenêtres Electron ;
- enregistrer les gestionnaires IPC ;
- sélectionner les dossiers et fichiers ;
- lire, écrire, déplacer, renommer, dupliquer et supprimer les documents ;
- rechercher récursivement dans l'espace de travail ;
- gérer les préférences, fichiers récents et modèles ;
- produire les exports PDF, DOCX et EML ;
- publier des brouillons sur WordPress ;
- gérer le coffre-fort local des mots de passe ;
- servir les ressources locales et restreindre les liens externes.

Le fichier [src/main/passwordVault.ts](/home/fred/Developpement/markdown-studio/src/main/passwordVault.ts) encapsule le coffre-fort. Les données sont chiffrées localement avec AES-256-GCM, la clé étant dérivée de la phrase secrète avec scrypt. Les clés et contenus déchiffrés sont conservés seulement en mémoire tandis que le coffre est déverrouillé.

### Preload

Le preload est [src/preload/index.ts](/home/fred/Developpement/markdown-studio/src/preload/index.ts). Il expose l'objet limité `window.workspace` au renderer avec `contextBridge`.

Le contrat TypeScript correspondant est déclaré dans [src/renderer/src/types.d.ts](/home/fred/Developpement/markdown-studio/src/renderer/src/types.d.ts). Cette façade doit rester aussi petite que possible : elle évite d'exposer Electron ou Node directement au renderer.

### Renderer

Le bootstrap React se trouve dans [src/renderer/src/main.tsx](/home/fred/Developpement/markdown-studio/src/renderer/src/main.tsx). Le composant racine [src/renderer/src/App.tsx](/home/fred/Developpement/markdown-studio/src/renderer/src/App.tsx) orchestre l'état global de l'application :

- espace de travail courant ;
- dossiers, recherche et fichiers récents ;
- onglets et documents ouverts ;
- sauvegarde automatique, conflits et récupération ;
- vue scindée ;
- présentation plein écran ;
- modèles ;
- publication WordPress ;
- coffre-fort des mots de passe.

Les principaux composants sont :

| Module | Responsabilité |
| --- | --- |
| `App.tsx` | Orchestration, état applicatif, opérations sur les documents |
| `MarkdownEditor.tsx` | Éditeur Tiptap, Markdown brut, outil d'apprentissage du français |
| `KanbanBoard.tsx` | Interface et interactions Kanban |
| `MermaidDiagram.tsx` | Prévisualisation interactive des blocs Mermaid |
| `Presentation.tsx` | Présentation défilante plein écran |
| `PasswordVault.tsx` | Interface du coffre-fort |
| `NotesPanel.tsx` | Annotations internes du document |
| `AppMenu.tsx` | Menu application et vérification des mises à jour |
| `MarkdownHelp.tsx` | Aide Markdown et Mermaid |

## 3. Flux principaux

### Ouvrir un espace de travail

```mermaid
sequenceDiagram
    participant U as Utilisateur
    participant R as Renderer
    participant P as Preload
    participant M as Processus principal
    participant FS as Fichiers locaux

    U->>R: Ouvrir un dossier
    R->>P: workspace.select()
    P->>M: IPC workspace:select
    M->>M: Dialogue natif
    M->>FS: Vérifier le dossier
    M-->>P: WorkspaceInfo
    P-->>R: WorkspaceInfo
    R->>P: workspace.list(directory)
    P->>M: IPC workspace:list
    M->>FS: Lire les entrées
    M-->>R: WorkspaceEntry[]
```

La racine choisie est mémorisée dans `userData`. Les chemins sont résolus par rapport à cette racine et les opérations sont protégées contre les sorties hors de l'espace de travail.

### Lire et enregistrer un document

```mermaid
sequenceDiagram
    participant R as Renderer
    participant P as Preload
    participant M as Processus principal
    participant FS as Fichiers locaux

    R->>P: workspace.read(path)
    P->>M: IPC workspace:read
    M->>FS: Lire le fichier .md
    M-->>R: Contenu Markdown

    R->>P: workspace.write(path, content, expectedContent)
    P->>M: IPC workspace:write
    M->>FS: Comparer au contenu attendu
    alt Fichier inchangé
        M->>FS: Écrire
        M-->>R: true
    else Conflit externe
        M-->>R: false
    end
```

Le renderer prépare une sauvegarde après une courte pause et conserve une sauvegarde explicite avec `Ctrl+S` / `Cmd+S`. Les brouillons de récupération sont conservés dans `localStorage` et proposent une restauration après une fermeture inattendue.

Le processus principal compare le contenu attendu au contenu sur disque avant d'écrire, sauf lorsque l'utilisateur a explicitement accepté l'écrasement. Cela permet de signaler les modifications externes.

### Conversion Markdown et édition visuelle

Tiptap gère le document sous forme de structure ProseMirror. Les extensions Markdown assurent la sérialisation vers et depuis le texte Markdown.

Des extensions locales complètent Tiptap pour :

- les images ;
- les tableaux ;
- les tâches ;
- les colonnes ;
- les blocs Mermaid ;
- les tableaux Kanban ;
- les notes internes ;
- les raccourcis emoji ;
- la correction locale de français ;
- les surlignages de recherche.

Les modules Markdown de [src/shared](/home/fred/Developpement/markdown-studio/src/shared) servent de contrat commun au renderer, au processus principal et aux exports.

### Export

```mermaid
sequenceDiagram
    participant R as Renderer
    participant P as Preload
    participant M as Processus principal

    R->>R: Render Mermaid en PNG
    R->>P: document.export(format, markdown, diagrams)
    P->>M: IPC document:export
    M->>M: Convertir Markdown + diagrammes
    alt PDF
        M->>M: Créer HTML puis printToPDF
    else DOCX
        M->>M: Convertir HTML vers DOCX
    else EML
        M->>M: Construire un message MIME
    end
    M-->>R: Chemin du fichier exporté
```

Les diagrammes Mermaid sont rendus dans le renderer puis transmis au processus principal sous forme d'images PNG intégrées au flux d'export.

### Cofre-fort

Le coffre-fort utilise un fichier JSON chiffré dans `userData/password-vault.json`. Il possède trois états : non initialisé, verrouillé et déverrouillé. Les opérations de liste et de modification ne sont autorisées qu'à l'état déverrouillé.

Le renderer ne reçoit jamais la phrase secrète sous forme persistante. Elle sert uniquement à dériver la clé en mémoire pendant l'opération de déverrouillage.

Si la phrase secrète est oubliée, une réinitialisation confirmée supprime le coffre local existant et en crée immédiatement un nouveau, vide, avec une nouvelle phrase maîtresse. Cette opération est irréversible. Pour un coffre partagé, elle repasse d'abord sur le coffre local : les données du dossier partagé ne sont pas modifiées.

## 4. Persistance

Les données sont locales et réparties selon leur nature :

| Donnée | Emplacement / mécanisme | Responsable |
| --- | --- | --- |
| Documents | Fichiers `.md` choisis par l'utilisateur | Processus principal |
| Images des documents | Fichiers voisins référencés en Markdown | Processus principal |
| Espace de travail courant | `settings.json` dans `userData` | Processus principal |
| Fichiers récents | `recent-files.json` dans `userData` | Processus principal |
| Modèles | Stockage applicatif dans `userData` | Processus principal |
| Coffre-fort | `password-vault.json` chiffré | Processus principal |
| Identifiants WordPress | `wordpress.json`, mot de passe via `safeStorage` | Processus principal |
| Thème, couleur, récupération | `localStorage` du renderer | Renderer |

Le dossier exact `userData` est fourni par Electron selon le système d'exploitation. Les documents ne sont jamais copiés dans une base centralisée par l'application.

## 5. Frontières de sécurité

- Le renderer utilise `contextIsolation: true`, `nodeIntegration: false` et `sandbox: true`.
- Les fenêtres Electron utilisent une API IPC strictement exposée par le preload.
- Les liens distants sont ouverts dans le navigateur système, pas dans une fenêtre de l'application.
- Les chemins du dossier de travail sont résolus et contrôlés pour empêcher les déplacements ou suppressions hors de la racine autorisée.
- La traversée de liens symboliques est bloquée dans les opérations de suppression sensibles.
- Les fichiers Markdown sont limités aux extensions `.md`.
- Les réponses WordPress sont limitées par durée et les configurations réseau sont validées.
- Les adresses UNC ne peuvent être activées pour les ressources du réseau qu'après choix explicite de l'emplacement.
- Les données du coffre-fort sont limitées en taille et validées avant déchiffrement puis modification.
- Les entrées exportées et les paramètres IPC sont vérifiés côté processus principal.

## 6. Construction et empaquetage

[electron.vite.config.ts](/home/fred/Developpement/markdown-studio/electron.vite.config.ts) construit séparément :

- `src/main/index.ts` : bundle du processus principal ;
- `src/preload/index.ts` : bundle de preload ;
- `src/renderer` : application Vite/React.

Les sorties sont produites dans `out/`. Electron Builder assemble ensuite l'archive ASAR dans `release/`.

Principaux scripts :

- `npm run dev` : Electron avec rechargement Vite ;
- `npm run build` : vérification TypeScript et build de production ;
- `npm test` : tests Vitest ;
- `npm run dist:linux` : AppImage et `.deb` Linux ;
- `npm run dist:win` : installateur NSIS Windows.

Le fichier [package.json](/home/fred/Developpement/markdown-studio/package.json) définit l'identifiant `fr.lagage.markdownstudio`, l'association des fichiers `.md` et les configurations des installateurs.

## 7. Intégration continue

Deux workflows GitHub Actions sont présents :

- [.github/workflows/test.yml](/home/fred/Developpement/markdown-studio/.github/workflows/test.yml) exécute les tests et le build à chaque push et pull request ;
- [.github/workflows/build-installers.yml](/home/fred/Developpement/markdown-studio/.github/workflows/build-installers.yml) construit les packages Linux et Windows, puis publie une release sur GitHub pour les tags `v*`.

## 8. Tests

Vitest couvre les modules du renderer, du processus principal et du dossier partagé.

Les suites existantes se concentrent notamment sur :

- workflows d'ouverture et d'édition ;
- sauvegarde avec détection de conflit ;
- récupération locale ;
- rendu Mermaid ;
- tableau Kanban ;
- conversion des colonnes ;
- export ;
- coffre-fort ;
- assistant d'écriture française ;
- parsing emoji et surlignage Markdown.

Les nouveaux comportements doivent idéalement être ajoutés dans le test local du module concerné. Une modification de contrat IPC doit être suivie simultanément dans le preload, les types du renderer et le gestionnaire principal.

## 9. Décisions architecturales

### Electron plutôt qu'une application Web

Electron fournit les dialogues natifs, l'accès contrôlé aux fichiers, les associations de fichiers `.md`, les exports locaux et les fonctionnalités de bureau sans serveur.

### Aucun backend applicatif permanent

Les documents et préférences restent locaux. L'application communique directement avec l'API WordPress choisie par l'utilisateur, sans passer par un serveur tiers.

### IPC explicite

Les opérations sensibles passent par des noms IPC descriptifs (`workspace:*`, `document:*`, `templates:*`, `password-vault:*`, `wordpress:*`). Cela garantit une seule frontière de sécurité facile à auditer.

### Shared modules

Les transformations structurées du Markdown, notamment les diagrammes, colonnes et Kanban, sont placées dans `src/shared` pour éviter que le renderer et le processus principal appliquent des règles légèrement différentes.

### État local du renderer

React conserve l'état interactif temporaire. Les données durables sont déléguées aux fichiers locaux, au `localStorage` ou au stockage sécurisé. Cette séparation évite une persistance implicite et rend les opérations système testables côté principal.
