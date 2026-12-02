# manga18fx

- **Média :** manhwa anglais traité comme manga. Contenu adulte.
- **Activation :** `adult: true`, `enabled: false` dans `initialSources`. Absent de la recherche unifiée, des recommandations et des suivis tant qu’il est arrêté.
- **Domaine vérifié :** `https://manga18fx.com/` répond en HTML (décembre 2026), derrière Cloudflare, sans challenge. Le catalogue est dans le HTML. Le modal `#adult_modal` est un avertissement côté navigateur, pas un verrou serveur.
- **CMS :** site custom (Bootstrap, `/css/site_v0526.css`, `/js/script-v1.js`). Pas WordPress, pas Madara, pas le même code que Manga18.club.
- **Fichier :** `server/sources/manga18fx.js`
- **Routes :** `catalog`, `filters`, `search`, `manga`, `chapter`, `image`
- **Catalogue :** page d’accueil et `/page/{n}`, cartes `.page-item` (24 titres observés).
- **Filtre vérifié :** genre `/manga-genre/{slug}/{page}`. Pas de filtre par tag.
- **Recherche :** `GET /search?q=&page=`.
- **Fiche :** auteur, artiste, genres, statut, titre alternatif, résumé `.dsct`, chapitres `li.a-h`.
- **Pages :** images HTTPS sur `imgNN.manga18fx.com` sous `/uploads/` ou `/online/`, dans `.read-content`. Les autres hôtes sont refusés.
- **Fetch :** HTTPS, cache HTML 5 min, timeout 20 s, un retry, pas de WebView ni de FlareSolverr.
