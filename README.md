# 🍽️ Recipe Automation VPS — v2.0

Backend API pour l'automatisation complète de publication d'articles recettes WordPress + Pinterest, orchestré via Google Sheets.

## 📁 Structure du projet

```
recipe-automation-vps/
├── server.js                 # Point d'entrée Express
├── package.json              # Dépendances
├── .env.example              # Variables d'environnement
├── routes/
│   ├── recipe.js             # Génération Gemini (contenu + prompt Midjourney)
│   ├── wordpress.js          # Publication WordPress (WPRM + SEO + Liens)
│   └── pinterest.js          # Workflow Pinterest (Templates + ImgBB + API)
├── templates/                # Templates PNG pour Pinterest (overlay)
└── logs/                     # Logs d'application
```

## 🚀 Installation

### 1. Prérequis
- Node.js 18+
- Un VPS Linux (Ubuntu/Debian recommandé)
- Un nom de domaine pointant vers le VPS
- Certificat SSL (Let's Encrypt via Certbot)

### 2. Cloner et installer
```bash
git clone <repo-url> recipe-automation-vps
cd recipe-automation-vps
cp .env.example .env
npm install
```

### 3. Configurer les variables d'environnement
Éditer `.env` :
```
VPS_API_KEY=votre-cle-api-securisee-32-caracteres
GEMINI_API_KEY=AIza-votre-cle-gemini
IMGBB_API_KEY=votre-cle-imgbb
PINTEREST_ACCESS_TOKEN=pina-votre-token-pinterest
```

### 4. Créer le dossier templates
```bash
mkdir -p templates logs
```

### 5. Lancer le serveur
```bash
# Développement
npm run dev

# Production (avec PM2 recommandé)
npm start
# ou
pm2 start server.js --name recipe-vps
```

### 6. HTTPS avec Nginx (recommandé)
```nginx
server {
    listen 443 ssl;
    server_name api.votresite.com;

    ssl_certificate /etc/letsencrypt/live/api.votresite.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api.votresite.com/privkey.pem;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

## 🔌 Endpoints API

| Méthode | Endpoint | Description |
|---------|----------|-------------|
| `POST` | `/api/recipe/generate` | Génère contenu recette via Gemini |
| `POST` | `/api/wordpress/publish` | Publie article sur WordPress |
| `POST` | `/api/wordpress/status` | Vérifie statut d'un article |
| `GET`  | `/api/pinterest/templates/list` | Liste les templates disponibles |
| `POST` | `/api/pinterest/boards` | Liste les boards Pinterest |
| `POST` | `/api/pinterest/generate` | Génère un Pin (template + ImgBB) |
| `POST` | `/api/pinterest/publish` | Publie un Pin sur Pinterest |
| `GET`  | `/api/health` | Health check |

## 🔐 Sécurité

- **API Key** obligatoire dans le header `X-API-Key` pour toutes les requêtes
- **Rate limiting** : 100 requêtes/minute par IP
- **Helmet** pour les headers de sécurité HTTP
- **CORS** configuré pour les origines autorisées uniquement

## 🧩 Intégration Google Sheets

1. Ouvrir Google Sheets → Extensions → Apps Script
2. Copier-coller le contenu de `Code.gs`
3. Créer les fichiers HTML (GenerateDialog.html, ScheduleDialog.html, PinterestDialog.html)
4. Exécuter `setupSheets()` une fois pour créer les onglets
5. Remplir l'onglet **Config** avec vos credentials
6. Autoriser les permissions OAuth

## 📝 WordPress Prérequis

- **WP Recipe Maker** installé et activé
- **Yoast SEO** ou **RankMath** installé
- **Application Passwords** activé (WordPress 5.6+)
- REST API accessible (`/wp-json/`)

## 📌 Pinterest Prérequis

- Compte **Pinterest Business**
- Application créée sur [developers.pinterest.com](https://developers.pinterest.com)
- Token OAuth avec scopes : `pins:read`, `pins:write`, `boards:read`

## 🎨 Templates Pinterest

Placer vos templates PNG (avec transparence) dans le dossier `templates/`.
Nommage : `template-id.png` (ex: `rustic.png`, `modern.png`).

Le template par défaut génère un overlay texte automatiquement si aucun fichier n'est trouvé.

## 🛠️ Dépannage

### Sharp compilation errors
```bash
npm install --build-from-source sharp
```

### WordPress upload fails
Vérifier que `post_max_size` et `upload_max_filesize` dans `php.ini` sont > 10M.

### Pinterest API errors
Vérifier que le token n'est pas expiré. Les tokens Pinterest v5 expirent après 30 jours.

## 📄 Licence

Propriétaire — Usage strictement réservé au client.
