# Gate de mise en service — mode argent réel

**État : BLOQUÉ — aucun feu vert n’est présumé.**

L’activation exige une preuve documentaire et une validation formelle de chaque point :

- [ ] Avis juridique local confirmant les autorisations requises pour le jeu, les mises, les gains et la promotion.
- [ ] Autorisations/licences obtenues auprès des autorités compétentes dans chaque territoire servi.
- [ ] Contrat marchand et autorisation écrite de SasPay pour ce modèle précis.
- [ ] Vérification d’âge, géorestriction, KYC/AML, sanctions et surveillance des transactions définies et testées.
- [ ] Jeu responsable : limites, pauses, auto-exclusion, historique, aide et traitement des plaintes.
- [ ] Règles du jeu, probabilités, RTP, plafonds et mécanisme de génération aléatoire documentés, vérifiés et publiés.
- [ ] Audit indépendant de sécurité et test d’intrusion, sans vulnérabilité critique/haute ouverte.
- [ ] Ledger en partie double ou registre comptable auditable, rapprochement de chaque partie, dépôt, retrait, frais et commission.
- [ ] Idempotence sur chaque mutation financière, y compris spin, dépôt, retrait, webhook et approbation agent.
- [ ] OTP à durée limitée, haché, tentatives limitées, invalidation après usage et notification sécurisée.
- [ ] Limitation de débit distribuée, anti-abus, journalisation d’audit, alertes et sauvegardes restaurables.
- [ ] Tests automatisés unitaires, intégration, charge, reprise après panne et parcours paiement sandbox.
- [ ] Politique de confidentialité, conservation/suppression, conditions générales et support publiés.
- [ ] Validation de production signée avec responsable, date et identifiant d’approbation.

## Déverrouillage technique (à ne pas utiliser avant la validation)

Le code V6 est désormais fail-closed. Ne configurer les variables suivantes qu’après validation complète de tous les points ci-dessus :

```env
REAL_MONEY_ENABLED=true
REAL_MONEY_APPROVAL_ID=REF_APPROBATION_FORMELLE
VITE_REAL_MONEY_ENABLED=true
SASPAY_MODE=sandbox # live uniquement après accord écrit du fournisseur
```

Le serveur reste la source d’autorité. Un flag client seul n’autorise jamais les opérations. L’identifiant d’approbation doit référencer un dossier vérifiable ; ce champ ne remplace aucune licence ni autorisation.
