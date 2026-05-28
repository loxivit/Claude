# Lowball — Greater Boston FSBO outreach pipeline

A semi-automated pipeline for finding affordable real estate in Greater Boston
and Nashua, NH. It scans FSBO and MLS listing sites for properties in target
ZIPs, flags signals of seller motivation (long time on market, price drops,
estate/probate language, "as-is", out-of-state owners), drafts honest lowball
offers that propose creative structures (owner financing, lease-option), and
routes every message through manual review before anything sends.

Every message is reviewed by a human. This is a net to catch listings
consistently — not a blast tool.

## The three pieces

| File            | Role                                                                                  |
|-----------------|---------------------------------------------------------------------------------------|
| `scanner.py`    | Backend. Scrapes listings, filters by criteria, flags motivation, drafts messages, sends approved ones. |
| `dashboard.jsx` | Review UI. Runs as a Claude artifact — paste it in, no hosting needed. Load `leads.json`, review/edit drafts, export `approved.json`. |
| `.env`          | Your ScraperAPI key and (when ready to send) SMTP / Twilio credentials.               |

`scanner.py` pulls from **FSBO.com** (HTML scraping) and **Redfin** (internal
CSV API) today. **Zillow**, **Craigslist**, and **forsalebyowner.com** are
stubbed for future buildout. Both live scrapers route through ScraperAPI to
avoid IP blocks from cloud/VPS addresses.

## Setup

```bash
pip install -r requirements.txt
cp .env.example .env      # then fill in your keys
```

## Workflow

```bash
# 1. Scan all sources → writes leads.json
python scanner.py scan

# 2. Review in the dashboard
#    Open dashboard.jsx as a Claude artifact, click "Load leads.json",
#    adjust the discount slider, edit wording, skip or approve each lead,
#    then "Export approved.json".

# 3. Send the approved messages
python scanner.py send approved.json
```

Handy test commands while building out scrapers:

```bash
python scanner.py test-fsbo 02139     # FSBO.com against one ZIP
python scanner.py test-redfin 02139   # Redfin against one ZIP
```

## Configuration

Edit the config block near the top of `scanner.py`:

- `TARGET_ZIPS` — the ZIP codes to scan (Cambridge, Brookline, Somerville, JP/Roxbury, South End, Nashua).
- `CRITERIA` — price range, min beds, min days-on-market, default discount %.
- `SOURCES` — which scanners run (the three stubs return `[]` until built out).

The default offer is 30% of asking (`discount_pct = 70`); the dashboard slider
overrides this per session at review time.

## Data files (gitignored)

`leads.json`, `approved.json`, and `sent_log.json` contain scraped seller
contact info (PII) and are excluded from git via `.gitignore`. `sent_log.json`
also de-dupes future scans so a seller isn't contacted twice.

## Legal & compliance — read before sending

This is the part that's easy to get wrong. The scrape-and-draft side is low
risk; the *send* side is where the real exposure is.

- **TCPA (SMS).** A phone number on a public FSBO listing is **not** consent to
  receive automated texts. Statutory damages run $500–$1,500 *per message*. The
  send command already gates each SMS behind a manual `y/N` confirmation — keep
  that gate. Consider whether you should be texting scraped numbers at all
  versus email-only.
- **CAN-SPAM (email).** These drafts intentionally omit unsubscribe links and a
  physical mailing address. A genuine, individualized offer to buy a specific
  person's advertised property is arguably a transactional inquiry rather than a
  commercial advertisement — but the line blurs as volume rises and templating
  increases. Know which side you're on before scaling up.
- **Scraping ToS.** FSBO.com, Redfin, Zillow, etc. each have terms that may
  prohibit scraping, and routing through ScraperAPI is specifically to get past
  anti-bot defenses. Public real-estate data scraping is widely done and is
  generally a civil/ToS matter rather than a criminal one, but it's on you to
  stay within each site's terms and to rate-limit politely (the scanner sleeps
  between requests).

Keeping volume low, every message human-reviewed, and the offers honest is what
keeps this on the right side of "individual buyer reaching out" rather than
"spam operation." Don't strip the review step.
