# EnBref

Application locale pour simplifier des textes compliqués.

## Ouvrir l'app sans IA

Double-cliquer sur `index.html`.

Dans ce mode, l'app utilise un moteur local basique. Il peut aider, mais il ne comprend pas vraiment tous les textes.

## Ouvrir l'app avec IA

1. Copier le fichier d'exemple :

```bash
cd ~/Desktop/EnBref-app
cp .env.example .env
```

2. Ouvrir `.env` et remplacer `votre_cle_api_ici` par votre vraie clé API OpenAI :

```text
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-5.5
PORT=4321
```

3. Lancer le serveur :

```bash
npm start
```

4. Ouvrir :

```text
http://localhost:4321
```

La clé API reste côté serveur. Elle n'est pas écrite dans le fichier HTML et le fichier `.env` est ignoré par `.gitignore`.

## Changer le modèle

Optionnel :

```text
OPENAI_MODEL=gpt-5.5
```

## Mettre en ligne

Le projet peut être déployé sur Render comme application Node.

1. Pousser le dossier sur un dépôt GitHub.
2. Créer un **Web Service** sur Render à partir de ce dépôt.
3. Laisser Render utiliser `render.yaml`, ou bien choisir :

```text
Build command: npm install
Start command: node server.js
Health check: /api/status
```

4. Ajouter les variables d'environnement dans Render :

```text
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-5.4-mini
STRIPE_SECRET_KEY=sk_live_...
STRIPE_PRICE_ID=price_...
PUBLIC_URL=https://ton-service.onrender.com
```

5. Déployer, puis utiliser l'URL publique `https://ton-service.onrender.com` dans Stripe comme site web de l'entreprise.

## Paiement Stripe

Le bouton `Payer l'offre +` crée une Checkout Session côté serveur et redirige vers Stripe. Le formulaire de carte n'est plus utilisé dans le site, car la saisie se fait sur la page Stripe hébergée.

Pour que le paiement fonctionne vraiment, il faut :

1. Une clé secrète Stripe valide.
2. Un `STRIPE_PRICE_ID` créé dans le Dashboard Stripe.
3. Une URL publique renseignée dans `PUBLIC_URL`.
