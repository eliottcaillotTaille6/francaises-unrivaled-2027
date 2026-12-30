# Les Françaises en Unrivaled

Site statique, sur le modèle des autres sites des Françaises (NCAA, Europe, LFB, étranger) : Gabby Williams et Marine
Johannès (Laces), Dominique Malonga (Breeze), saison 2027 (8 janvier – mars). Tous les matchs joués sont
encadrés, à la demande de l'éditeur (`config/site.json` → `highlight`, seuil à 0 point).

- **Source** : unrivaled.basketball (pages publiques, autorisées par robots.txt), voir `scripts/lib/unrivaled.mjs` :
  calendrier, feuille de match, play-by-play, match complet YouTube proposé par la page du match.
- **Joueuses** : `data/players.json`. Une joueuse est reconnue par l'adresse de sa page (`unrivaled_slug`), jamais par
  son nom. En cas de changement de club, modifier `club`.
- **Contrôle** : un match n'est publié que si la somme des points des joueuses de chaque équipe égale le score ; sinon
  il est listé dans `data/missing-games.md`. Si un match du calendrier n'est pas lu, la mise à jour s'arrête et les
  données restent telles quelles.
- **Dates** : `date` est la date américaine ; l'affichage donne la nuit et l'heure de Paris.

```bash
node scripts/update.mjs                                    # mise à jour
node scripts/update.mjs --season 2026 --out /tmp/x.json    # essai sur la saison 2026 (Malonga)
node scripts/build-site.mjs                                # assemble le site dans _site/
PORT=4325 node scripts/serve.mjs                           # site local
```
