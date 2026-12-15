# Sécurité et récupération des données

Markdown Workspace protège vos fichiers et vos modifications.

## Principes

1. **Les fichiers sur le disque font référence.** L’application fonctionne sans base de données propriétaire.
2. **Enregistrement atomique.** L’application écrit d’abord dans un fichier temporaire, puis le renomme pour éviter de laisser un fichier partiellement écrit.
3. **Protection contre les conflits.** Si un autre programme modifie un fichier ouvert, vous choisissez les changements à conserver.
4. **Récupération après un arrêt accidentel.** L’application crée régulièrement des copies de vos modifications non enregistrées et vous propose de les restaurer au redémarrage.

## Éditeurs externes

Vous pouvez utiliser Markdown Workspace avec Cursor, Git et d’autres outils. L’application surveille les chemins autorisés pour détecter les modifications externes.

| État du document | Comportement |
|---|---|
| Aucune modification locale en attente | L’application peut recharger automatiquement le fichier lorsqu’il change sur le disque. |
| Modifications non enregistrées | Vos modifications sont conservées. Vous pouvez comparer les versions, garder la vôtre, accepter celle du disque ou les fusionner. La fusion à trois versions est proposée lorsqu’elle est disponible. |

## Emplacement des copies de récupération

Les copies se trouvent dans le dossier des données de l’application.

```text
{app_data_dir}/recovery/
  manifest.json
  blobs/{snapshotId}.json
```

L’application ne les écrit **jamais** dans `settings.json`, `session.json`, `workspace.json` ou vos fichiers Markdown d’origine.

| Paramètre | Valeur par défaut |
|---|---|
| Durée d’inactivité avant la création d’une copie | **2 secondes** (`recoveryIdleMs`) |
| Durée de conservation | **14 jours** (`recoveryRetentionDays`) |
| Espace total réservé aux copies | **128 Mio** (limite fixe) |
| Versions conservées par document | **2** au maximum (`current` et `previous`) |

Chaque copie porte un identifiant unique (UUID) comme nom de fichier. L’application vérifie son intégrité au moyen d’une empreinte SHA-256 et l’enregistre de façon atomique (synchronisation par `fsync`, puis renommage). En cas de défaillance du stockage, un avertissement persistant vous indique que vos modifications ne sont plus protégées. Vous pouvez toujours enregistrer vos fichiers manuellement.

## Au redémarrage

Si des copies d’une session précédente subsistent, par exemple après un arrêt accidentel, Markdown Workspace affiche l’écran de récupération **avant** de rouvrir vos onglets habituels. Vous pouvez restaurer chaque copie dans un onglet, l’enregistrer ailleurs ou la supprimer définitivement. Une fois toutes les copies traitées, choisissez **Continuer**. L’application rouvre votre dernière session en conservant les onglets récupérés et leur contenu.

## Suppression ou déplacement

Si un autre programme déplace ou supprime un fichier ouvert, l’application vous signale que le fichier est introuvable. Vos modifications non enregistrées sont conservées. Utilisez **Enregistrer sous…** ou restaurez une copie de récupération si elle est disponible.

## Garanties

- Si le fichier change sur le disque, l’application vous demande de choisir avant d’écraser vos modifications.
- Toute suppression de modifications non enregistrées nécessite votre confirmation.
- Les autres programmes restent libres de modifier vos fichiers, sans verrouillage.
- L’application signale que vos modifications ne sont plus protégées si le stockage de récupération est indisponible ou désactivé.
- Les copies de récupération restent séparées des paramètres et de vos dossiers de documents.

Ces règles s’appliquent aux fichiers ouverts, aux modifications externes et à la récupération au démarrage.
