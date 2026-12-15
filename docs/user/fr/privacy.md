# Confidentialité

Markdown Workspace fonctionne **en local et protège vos données par défaut**.

## Collecte de données

- Aucun compte n’est requis.
- La synchronisation dans le cloud ne fait pas partie de la version grand public prévue.
- Les versions distribuées ne collectent ni données de télémétrie ni statistiques d’utilisation.
- Lors de la rédaction courante, le contenu des documents reste sur votre appareil.

## Utilisation du réseau

Les connexions réseau sont facultatives.

| Activité | Déclenchement | Destinations |
|---|---|---|
| **Recherche de mises à jour** | Via **À propos → Rechercher des mises à jour**, ou automatiquement si vous activez cette option, désactivée par défaut | `github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com` (manifeste et fichiers de mise à jour signés) |
| **Images distantes** | Uniquement si les paramètres de l’aperçu l’autorisent (Bloquer, Demander ou Autoriser) | Adresses des images que vous choisissez de charger |

Dans **À propos**, le bouton **Mentions légales des tiers** peut ouvrir la page correspondante sur GitHub dans votre navigateur.

## Données locales

L’application conserve les données suivantes uniquement sur votre appareil.

- Paramètres et préférences
- État de la session (onglets ouverts, position de la fenêtre)
- Copies de récupération des modifications non enregistrées, conservées séparément des paramètres
- Liste des fichiers récents (chemins uniquement)
- Journaux de diagnostic dans le dossier des données de l’application (`logs/app.jsonl` et ses archives)

## Journaux et diagnostics

Les journaux de diagnostic restent **sur votre appareil**. Par défaut, ils consignent le déroulement des ouvertures, des enregistrements et des recherches, ainsi que les erreurs et leurs identifiants de corrélation. Ils excluent le texte de vos documents, le contenu du presse-papiers, les requêtes de recherche, les résultats et leurs extraits. Pour chaque chemin, seuls le nom final du fichier et une courte empreinte sont conservés.

Dans **Paramètres → Confidentialité**, trois commandes permettent de gérer les diagnostics.

- **Ouvrir le dossier des journaux** affiche le dossier local `logs/`.
- **Effacer les journaux** supprime uniquement les journaux autorisés. Les copies de récupération, les paramètres et les documents restent intacts.
- **Exporter les diagnostics…** affiche un aperçu avant d’enregistrer une archive ZIP. Elle contient des informations sur la compilation et le système, un résumé de la configuration sans données sensibles et, à votre demande, les journaux autorisés. Pour le CSS personnalisé, seuls sa longueur et son empreinte sont incluses.

Vous choisissez l’emplacement de l’archive. L’application ne l’envoie jamais automatiquement. Les copies de récupération, les données des documents de la session et le contenu des fichiers sont exclus.

## Vos documents

Vos fichiers Markdown vous appartiennent. Ils sont enregistrés en texte brut sur votre appareil et restent lisibles dans n’importe quel éditeur.

Consultez aussi les rubriques [Mises à jour](../updates.md) et [Sécurité et récupération des données](data-safety-and-recovery.md).
