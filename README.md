# 🎄 Adventní Kalendář - Cloudflare Deployment

Kompletní adventní kalendář se skupinovým sdílením a fotkami.

## Funkce

- ✅ 24 zajímavých denních úkolů
- 👥 Skupinové sdílení progresu
- 📸 Nahrávání fotek u vybraných úkolů (kreativita, jídlo, selfie...)
- 🏆 Žebříček členů skupiny
- 🖼️ Galerie fotek ze skupiny
- ❄️ Krásná zimní grafika s padajícím sněhem

## Technologie

- **Frontend**: Vanilla HTML/CSS/JS (no build required)
- **Backend**: Cloudflare Workers
- **Database**: Cloudflare KV
- **Storage**: Cloudflare R2 (fotky)

## Rychlý start

### 1. Požadavky

```bash
npm install -g wrangler
wrangler login
```

### 2. Vytvoření KV namespace

```bash
# Produkce
wrangler kv:namespace create ADVENT_KV
# Preview/dev
wrangler kv:namespace create ADVENT_KV --preview
```

Zkopíruj vygenerovaná ID do `wrangler.toml`.

### 3. Vytvoření R2 bucket

```bash
wrangler r2 bucket create advent-photos
```

### 4. Aktualizace wrangler.toml

```toml
name = "advent-calendar-api"
main = "worker.js"
compatibility_date = "2024-01-01"

[[kv_namespaces]]
binding = "ADVENT_KV"
id = "YOUR_PRODUCTION_KV_ID"
preview_id = "YOUR_PREVIEW_KV_ID"

[[r2_buckets]]
binding = "ADVENT_PHOTOS"
bucket_name = "advent-photos"
```

### 5. Deploy

```bash
# Lokální vývoj
wrangler dev

# Produkční deploy
wrangler deploy
```

### 6. Hostování frontendu

Můžeš použít Cloudflare Pages:

```bash
# V adresáři s index.html
wrangler pages deploy . --project-name=advent-calendar
```

Nebo nakonfiguruj Worker aby servíroval HTML:

```javascript
// Přidej na začátek worker.js
if (path === '/' || path === '/index.html') {
  return new Response(HTML_CONTENT, {
    headers: { 'Content-Type': 'text/html' }
  });
}
```

## Struktura API

### Endpointy

| Method | Endpoint | Popis |
|--------|----------|-------|
| POST | `/api/groups` | Vytvoření nové skupiny |
| GET | `/api/groups/:code` | Získání dat skupiny |
| POST | `/api/groups/:code/join` | Připojení ke skupině |
| POST | `/api/groups/:code/progress` | Aktualizace progresu |
| POST | `/api/groups/:code/photo` | Nahrání fotky |
| GET | `/api/photos/:path` | Získání fotky |

### Příklady

**Vytvoření skupiny:**
```bash
curl -X POST https://your-worker.workers.dev/api/groups \
  -H "Content-Type: application/json" \
  -d '{"creatorName": "Petr", "groupName": "Rodina"}'
```

**Připojení ke skupině:**
```bash
curl -X POST https://your-worker.workers.dev/api/groups/santa-snow-42/join \
  -H "Content-Type: application/json" \
  -d '{"memberName": "Jana"}'
```

## Úprava úkolů

Úkoly jsou definovány v `tasks` array v `index.html`:

```javascript
const tasks = [
  { 
    id: 1, 
    emoji: "💪", 
    title: "Ranní energie", 
    task: "20 dřepů hned po probuzení", 
    requiresPhoto: false 
  },
  // ...
];
```

Nastav `requiresPhoto: true` pro úkoly vyžadující fotku.

## Úkoly s povinnou fotkou

Aktuálně nastaveno pro tyto úkoly:
- 7: Kreativita (nakresli něco)
- 9: Krása kolem (vyfoť něco)
- 14: Gurmán (nové jídlo)
- 16: Hráč (desková hra)
- 21: Pekař (něco sladkého)
- 22: Tradice (ruční dopis)
- 24: Foto roku (selfie)

## Bezpečnost

- Invite kódy jsou generovány jako readable kombinace slov
- Každý člen má unikátní ID uložené v localStorage
- Fotky jsou ukládány s náhodným ID
- CORS hlavičky povolují přístup ze všech domén (uprav pro produkci)

## Customizace

### Barvy
Hlavní barvy v CSS:
- Zlatá: `#c9a227`, `#8b6914`
- Zelená (completed): `#2d5a3d`, `#64c896`
- Pozadí: `#0a0f1a`, `#1a1f35`

### Písma
- Nadpisy: Playfair Display
- Texty: Crimson Text

## Limity Cloudflare

- KV: 100k čtení/den (free), 1M+ (paid)
- R2: 10GB storage free, 1M Class A ops, 10M Class B ops
- Workers: 100k req/den free, unlimited paid

Pro větší skupiny (100+ členů) zvažte:
- Denormalizaci dat v KV
- Caching s Workers Cache API
- Komprese fotek před uploadem

## Licence

MIT - volně použij pro vlastní advent! 🎅
