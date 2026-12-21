# Product

<!-- impeccable:product-schema 1 -->

## Platform

adaptive

RGitJournal est une application de bureau Tauri pour Windows 10 et 11, macOS et
Linux, notamment Debian, Fedora et leurs dérivées. Le tableau et les formulaires
partagent une interface. Les menus et raccourcis suivent les conventions de
chaque système.

## Users

Le public principal est constitué de développeurs qui tiennent leur journal de
travail. Ils s’appuient sur leur historique Git et complètent le journal avec les
tâches qu’ils souhaitent déclarer manuellement.

## Product Purpose

Transformer l’activité d’un dépôt Git en un journal que le développeur peut
relire, corriger et exporter. Le journal permet de retrouver l’origine d’une
entrée, de consulter les durées déclarées et de repérer les tâches en cours.

## Operating Context

Le développeur crée ou ouvre un fichier `.gitj` dans son dépôt local. Git retrouve
le dépôt parent, puis le journal sélectionne les commits selon les auteurs et
la date de début du projet. Des commentaires d’issues GitHub peuvent compléter
la collecte lorsqu’ils sont activés.

Dans le bureau, le développeur peut consulter le tableau et ses statistiques,
ajouter des entrées manuelles, modifier les informations du journal ou en exclure
des commits. Les exports du bureau sont PDF, Markdown et CSV. La CLI et l’action
GitHub permettent aussi de générer un journal Markdown automatiquement.

## Capabilities and Constraints

- Git doit être installé pour lire l’historique local. Une URL de dépôt est
  facultative pour collecter les commits.
- Le format `.gitj` conserve les champs personnalisés, les colonnes et les
  exceptions des projets existants. Le fichier peut être versionné avec le dépôt.
- Le regroupement du bureau suit le calendrier UTC. Le Markdown de la CLI
  dispose d’un fuseau configurable.
- Le tableau propose une vue compacte avec accès aux détails lorsque la fenêtre
  est étroite ou que le zoom est élevé. Le bureau dispose de thèmes clair, sombre
  et système, ainsi que de raccourcis clavier documentés.

## Brand Commitments

Le nom de l’application est RGitJournal. L’interface et la documentation du dépôt
utilisent le français.

## Evidence on Hand

- [README.md](README.md) documente les parcours, les exports et les plateformes.
- [doc/gitjournal.gitj](doc/gitjournal.gitj) fournit un exemple de projet.
- [doc/tauri-parity.md](doc/tauri-parity.md) décrit les comportements vérifiés et
  les limites de validation par plateforme.

## Product Principles

1. Préserver la provenance des entrées. Distinguer les commits, les commentaires
   et les saisies manuelles, et afficher les durées issues des données déclarées.
2. Garder la collecte des commits locale. Signaler les erreurs de collecte
   séparément des résultats vides.
3. Permettre au développeur de corriger le journal tout en préservant l’historique
   Git et les fichiers de projet existants.
