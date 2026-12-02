# manga18club

- **Média :** manhwa anglais traité comme manga. Contenu adulte.
- **Activation :** `adult: true`, `enabled: false` dans `initialSources`. Absent de la recherche unifiée, des recommandations et des suivis tant qu’il est arrêté.
- **Domaine vérifié :** `https://manga18.club/` répond en HTML (décembre 2026). Cookie `ci_session` et jeton CSRF : CodeIgniter. Le HTML public du catalogue, de la fiche et du chapitre arrive sans session préalable.
- **CMS :** CodeIgniter (`/manga-club/js/custom.js`, Bootstrap 3). Distinct de Manga18fx.
- **Fichier :** `server/sources/manga18club.js`
- **Routes :** `catalog`, `filters`, `search`, `manga`, `chapter`, `image`
- **Dernières mises à jour :** `/latest-release/{n}`, section « Manhwa Update » (environ 80 cartes `.story_item` par page observée).
- **Filtre vérifié :** genre `/manga-list/{slug}/{page}`. Pas de filtre par tag.
- **Recherche :** `GET /list-manga?search=&page=`.
- **Fiche :** auteur, artiste, catégories, statut « On Going », autre nom, résumé `.detail_reviewContent`.
- **Chapitres :** ancres `chapter_num`, y compris `/chap-{n}` et les segments numériques. Si le plus grand numéro dépasse nettement la liste de la fiche, une seule lecture du `<select id="slcChapter">` du dernier chapitre complète la liste. Le HTML est mis en cache.
- **Pages :** tableau `slides_p_path` de chaînes base64. Décodage statique vers `https://cdn.manga18.club/manga/…`. Le script obfusqué n’est pas exécuté. Les archives `azmin…/download/` sont refusées. Seules les couvertures de cet hôte sont acceptées.
- **Fetch :** FlareSolverr en premier (`preferFlareSolverr`), comme Novels Paradise. Le HTML direct n’est tenté que si FlareSolverr est absent ou en échec. Cache 5 min, timeout 40 s. Les images du CDN restent en HTTPS direct. Depuis cette machine, Cloudflare bloque le fetch direct (403).
