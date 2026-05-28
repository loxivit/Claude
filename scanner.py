"""
Greater Boston FSBO outreach — backend scanner & sender.

What this does:
  1. Scans configured sources for FSBO and motivated-seller listings in your target ZIPs.
  2. Filters to leads matching your criteria (price range, beds, etc).
  3. Writes results to leads.json — the same shape the React dashboard consumes.
  4. After you approve drafts in the dashboard and export approved.json,
     this script can read approved.json and actually send the emails/SMS.

What this DOESN'T do out of the box:
  - The Zillow/FSBO.com/Craigslist scrapers are stubs. Each site has its own
    anti-bot defenses. You'll need to fill in real scraping logic, ideally
    via a service like ScraperAPI or Bright Data to handle IP rotation,
    captchas, and rendering. DO NOT run aggressive scrapers without rate
    limiting — you'll get IP-banned fast and may violate ToS.
  - SMTP and Twilio credentials need to be set in .env.

Setup:
  pip install requests beautifulsoup4 python-dotenv twilio
  cp .env.example .env  # then edit with your creds

Usage:
  python scanner.py scan          # run the scanners, write leads.json
  python scanner.py send approved.json   # send approved messages

Legal notes:
  - TCPA: never send automated SMS to a number without prior express consent.
    A phone number on a public FSBO listing is NOT consent for automated
    texts. The SMS path here is gated on a manual confirmation per-lead.
  - Each site's ToS may prohibit scraping. You are responsible for compliance.
"""

import json
import os
import re
import smtplib
import sys
import time
from dataclasses import dataclass, asdict, field
from datetime import datetime
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from pathlib import Path
from typing import Optional

# Load .env file if it exists (for SCRAPER_API_KEY, SMTP creds, Twilio creds)
try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass  # python-dotenv not installed; creds must be set in environment


# ─────────────────────────── Config ────────────────────────────

TARGET_ZIPS = {
    # Boston / Cambridge / Brookline / Somerville core
    "02139", "02140", "02141", "02142",   # Cambridge
    "02445", "02446", "02447",            # Brookline
    "02143", "02144", "02145",            # Somerville
    "02130", "02131", "02119",            # JP / Roxbury
    "02118", "02119", "02120", "02121",   # South End / Roxbury
    # Nashua NH (per stated interest)
    "03060", "03062", "03063", "03064",
}

CRITERIA = {
    "min_price": 200_000,
    "max_price": 1_500_000,
    "min_beds": 1,
    "min_days_on_market": 30,   # don't bother fresh listings
    "discount_pct": 70,         # default offer = 30% of asking
}

SOURCES = ["zillow_fsbo", "fsbo_com", "redfin", "craigslist", "forsalebyowner_com"]

LEADS_FILE = Path("leads.json")
SENT_LOG = Path("sent_log.json")


# ─────────────────────────── Data model ────────────────────────────

@dataclass
class Listing:
    id: str
    address: str
    zip_code: str
    list_price: int
    beds: int
    baths: float
    sqft: Optional[int]
    days_on_market: int
    price_drops: int
    source: str
    seller_name: str
    seller_email: Optional[str]
    seller_phone: Optional[str]
    notes: str
    flags: list = field(default_factory=list)
    listing_url: Optional[str] = None
    scanned_at: str = field(default_factory=lambda: datetime.utcnow().isoformat())

    def offer_price(self, discount_pct: int) -> int:
        raw = self.list_price * (1 - discount_pct / 100)
        return int(round(raw / 1000) * 1000)


# ─────────────────────────── Scraper stubs ────────────────────────────
#
# Each function should return a list[Listing]. The real implementation
# needs to handle pagination, rate limiting, anti-bot, and parsing.
# Recommended approach: use ScraperAPI or Bright Data for the fetch
# layer, then BeautifulSoup or selectolax for parsing.

def scan_zillow_fsbo(zips: set[str]) -> list[Listing]:
    """
    Zillow FSBO scan. Zillow's listing endpoints are heavily protected:
      - Cloudflare bot detection
      - Required cookies set by JS
      - Rate limits ~20 req/min per IP before challenge
    Use a headless browser (Playwright) or a paid proxy service.

    Target URL pattern:
      https://www.zillow.com/homes/fsbo/{zip}_rb/
    """
    print(f"[zillow_fsbo] would scan {len(zips)} ZIPs — stub returning []")
    return []


def scan_fsbo_com(zips: set[str]) -> list[Listing]:
    """
    FSBO.com scraper — pulls the Massachusetts state listing page and parses
    each listing card for address, price, beds, baths, sqft.

    How it works:
      1. Fetches https://fsbo.com/search/list/state/ma (server-rendered HTML).
      2. Parses each listing link for address, city, state, ZIP, price, beds/baths/sqft.
      3. Filters to only the ZIPs you care about.
      4. Optionally fetches each detail page for seller contact info (slower).

    Limitations:
      - FSBO.com detail pages are JavaScript-rendered (React/Next.js), so
        seller name/email/phone may not be in the raw HTML. For full contact
        info you'd need a headless browser (Playwright) or a paid service.
      - This implementation gets you the listing data from the card view,
        which is enough to identify leads and draft outreach.
      - The site currently shows ~50-80 MA listings total, so pagination
        is unlikely to be needed, but we handle it if links appear.

    Rate limiting: 3-second delay between requests. Be polite.
    """
    import requests
    from bs4 import BeautifulSoup

    TARGET_URL = "https://fsbo.com/search/list/state/ma"
    HEADERS = {
        "User-Agent": (
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
            "AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/126.0.0.0 Safari/537.36"
        ),
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Accept-Encoding": "gzip, deflate, br",
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "none",
        "Sec-Fetch-User": "?1",
        "Upgrade-Insecure-Requests": "1",
        "Cache-Control": "max-age=0",
    }

    # ── Decide how to fetch: ScraperAPI (recommended) or direct ──
    scraper_api_key = os.environ.get("SCRAPER_API_KEY", "")
    if scraper_api_key:
        # ScraperAPI handles IP rotation, browser rendering, and anti-bot
        fetch_url = (
            f"http://api.scraperapi.com"
            f"?api_key={scraper_api_key}"
            f"&url={TARGET_URL}"
            f"&render=true"       # render JS for full content
        )
        print(f"[fsbo_com] Using ScraperAPI to fetch MA listings...")
    else:
        fetch_url = TARGET_URL
        print(f"[fsbo_com] Fetching MA listings directly (no ScraperAPI key set)...")

    session = requests.Session()
    session.headers.update(HEADERS)

    try:
        if not scraper_api_key:
            # Visit homepage first to pick up cookies (only for direct requests)
            session.get("https://fsbo.com/", timeout=15)
            time.sleep(1)
        resp = session.get(fetch_url, timeout=60)
        resp.raise_for_status()
    except requests.RequestException as e:
        print(f"[fsbo_com] Failed to fetch listing page: {e}")
        if not scraper_api_key:
            print()
            print(f"  ╔══════════════════════════════════════════════════════════╗")
            print(f"  ║  FSBO.com blocked the request (403 Forbidden).         ║")
            print(f"  ║  This happens from cloud/VPS IPs. Two fixes:           ║")
            print(f"  ║                                                        ║")
            print(f"  ║  Option A — Run from your home computer instead.       ║")
            print(f"  ║    Residential IPs usually aren't blocked.             ║")
            print(f"  ║                                                        ║")
            print(f"  ║  Option B — Use ScraperAPI (free tier: 1000 req/mo):   ║")
            print(f"  ║    1. Sign up at https://www.scraperapi.com            ║")
            print(f"  ║    2. Copy your API key                                ║")
            print(f"  ║    3. Add to your .env file:                           ║")
            print(f"  ║       SCRAPER_API_KEY=your_key_here                    ║")
            print(f"  ║    4. Run the scanner again                            ║")
            print(f"  ╚══════════════════════════════════════════════════════════╝")
            print()
        return []

    soup = BeautifulSoup(resp.text, "html.parser")
    listings: list[Listing] = []

    # ── Parse listing links ──
    # Each listing card is an <a> tag linking to /search/{id} with text like:
    #   "15 Lawton St\nAyer, MA\n$549,900\n3 BD · 2 BA · 1,500 sqft"
    # We find all links whose href starts with /search/ and contain price info.

    listing_links = soup.find_all("a", href=re.compile(r"^/search/\S+"))

    # De-dupe by href (the page sometimes repeats links)
    seen_hrefs: set[str] = set()
    unique_links = []
    for link in listing_links:
        href = link.get("href", "")
        if href not in seen_hrefs and "$" in link.get_text():
            seen_hrefs.add(href)
            unique_links.append(link)

    print(f"[fsbo_com] Found {len(unique_links)} listing cards on page")

    for link in unique_links:
        href = link.get("href", "")
        raw_text = link.get_text(separator="\n").strip()

        # ── Extract the listing ID from the URL path ──
        # href looks like: /search/cmp2tdqbh23hhs601mjq3n18h
        #              or: /search/15-lawton-st-ayer-ma-01432-1779388729855
        listing_id = href.split("/search/")[-1] if "/search/" in href else href

        # ── Parse address and ZIP ──
        # Typical text block (newline-separated):
        #   "15 Lawton St"
        #   "Ayer, MA"
        #   "$549,900"
        #   "3 BD · 2 BA · 1,500 sqft"
        lines = [ln.strip() for ln in raw_text.split("\n") if ln.strip()]
        if len(lines) < 3:
            continue  # not enough info to parse

        # Street is usually first line, city/state second
        street = lines[0]
        city_state_line = lines[1] if len(lines) > 1 else ""

        # Try to extract ZIP from the href (slug-style URLs often end with ZIP)
        zip_match = re.search(r"\b(\d{5})\b", href)
        # Also try the city/state line or full text
        if not zip_match:
            zip_match = re.search(r"\b(\d{5})\b", raw_text)

        zip_code = zip_match.group(1) if zip_match else ""

        # Build full address
        if city_state_line and city_state_line != street:
            address = f"{street}, {city_state_line}"
            if zip_code and zip_code not in address:
                address += f" {zip_code}"
        else:
            address = street

        # ── Filter by ZIP early (skip non-target ZIPs) ──
        if zip_code and zip_code not in zips:
            continue
        # If we couldn't extract a ZIP at all, keep it — we'll filter later
        # (some cards don't show ZIP in the card text)

        # ── Parse price ──
        price = 0
        price_match = re.search(r"\$[\d,]+", raw_text)
        if price_match:
            price = int(price_match.group().replace("$", "").replace(",", ""))

        # ── Parse beds / baths / sqft ──
        beds = 0
        baths = 0.0
        sqft = None

        beds_match = re.search(r"(\d+)\s*BD", raw_text, re.IGNORECASE)
        if beds_match:
            beds = int(beds_match.group(1))

        baths_match = re.search(r"([\d.]+)\s*BA", raw_text, re.IGNORECASE)
        if baths_match:
            baths = float(baths_match.group(1))

        sqft_match = re.search(r"([\d,]+)\s*sqft", raw_text, re.IGNORECASE)
        if sqft_match:
            sqft = int(sqft_match.group(1).replace(",", ""))

        # ── Build the Listing object ──
        listing = Listing(
            id=f"fsbo-{listing_id}",
            address=address,
            zip_code=zip_code,
            list_price=price,
            beds=beds,
            baths=baths,
            sqft=sqft,
            days_on_market=0,      # not available from card view
            price_drops=0,         # not available from card view
            source="fsbo_com",
            seller_name="",        # would need detail page + JS rendering
            seller_email=None,     # would need detail page + JS rendering
            seller_phone=None,     # would need detail page + JS rendering
            notes="",
        )
        listings.append(listing)
        print(f"  → {address} — {fmt_price(price)}, {beds}bd/{baths}ba")

    # ── Summary ──
    in_target = [l for l in listings if l.zip_code in zips]
    print(f"[fsbo_com] {len(listings)} total parsed, {len(in_target)} in target ZIPs")
    return listings


def scan_redfin(zips: set[str]) -> list[Listing]:
    """
    Redfin scraper — uses Redfin's internal CSV download endpoint.

    How it works:
      1. For each target city/region, hits /stingray/api/gis-csv which returns
         a CSV of up to 350 listings per query.
      2. Parses CSV rows for address, price, beds, baths, sqft, days on market,
         ZIP, and the Redfin listing URL.
      3. Filters to target ZIPs.

    Key details:
      - The CSV endpoint returns MLS listings (agent-listed), not just FSBOs.
        We include all of them because motivated sellers list with agents too,
        and the flags (long DOM, price drops) still apply.
      - Redfin caps results at 350 per query. We query by city to stay under.
      - region_type=6 means city. The region_id comes from Redfin's URL
        structure: /city/{region_id}/{state}/{city_name}
      - No ScraperAPI needed for this endpoint in most cases — it's lighter
        on bot protection than their main site. Falls back to ScraperAPI if
        a direct request fails.

    Rate limiting: 3-second delay between region queries.
    """
    import csv
    import io
    import requests

    # Map of city name → (region_id, market) for your target areas.
    # region_id comes from the Redfin URL: /city/{id}/MA/{CityName}
    # market is used in the API params (e.g. "boston").
    REDFIN_REGIONS = {
        "Boston":     {"region_id": 1826,  "region_type": 6, "market": "boston"},
        "Cambridge":  {"region_id": 2833,  "region_type": 6, "market": "boston"},
        "Brookline":  {"region_id": 36099, "region_type": 6, "market": "boston"},
        "Somerville": {"region_id": 17832, "region_type": 6, "market": "boston"},
        "Nashua":     {"region_id": 13218, "region_type": 6, "market": "boston"},
    }

    HEADERS = {
        "User-Agent": (
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
            "AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/126.0.0.0 Safari/537.36"
        ),
        "Accept": "text/csv,text/plain,*/*",
        "Referer": "https://www.redfin.com/",
    }

    CSV_ENDPOINT = "https://www.redfin.com/stingray/api/gis-csv"

    scraper_api_key = os.environ.get("SCRAPER_API_KEY", "")
    all_listings: list[Listing] = []
    seen_addresses: set[str] = set()  # de-dupe across overlapping regions

    for city_name, region_info in REDFIN_REGIONS.items():
        params = {
            "al": 1,
            "market": region_info["market"],
            "min_price": CRITERIA["min_price"],
            "max_price": CRITERIA["max_price"],
            "num_homes": 350,
            "ord": "days-on-redfin-desc",      # longest on market first
            "page_number": 1,
            "region_id": region_info["region_id"],
            "region_type": region_info["region_type"],
            "sf": "1,2,3,5,6,7",
            "status": 9,                        # active listings
            "uipt": "1,2,3,4,5,6,7,8",         # all property types
            "v": 8,
        }

        # Build the URL
        param_str = "&".join(f"{k}={v}" for k, v in params.items())
        direct_url = f"{CSV_ENDPOINT}?{param_str}"

        if scraper_api_key:
            from urllib.parse import quote
            fetch_url = (
                f"http://api.scraperapi.com"
                f"?api_key={scraper_api_key}"
                f"&url={quote(direct_url, safe='')}"
            )
        else:
            fetch_url = direct_url

        print(f"[redfin] Fetching {city_name} listings...")

        try:
            resp = requests.get(fetch_url, headers=HEADERS, timeout=60)
            resp.raise_for_status()
        except requests.RequestException as e:
            print(f"[redfin] Failed for {city_name}: {e}")
            if "403" in str(e) and not scraper_api_key:
                print(f"[redfin] Try setting SCRAPER_API_KEY in .env")
            continue

        # ── Parse the CSV ──
        # Redfin CSV has a disclaimer line at the top before the header row.
        # We need to skip any lines that don't start with a valid column name.
        raw_text = resp.text
        lines = raw_text.split("\n")

        # Find the header line (starts with "SALE TYPE" or contains "ADDRESS")
        header_idx = None
        for i, line in enumerate(lines):
            if "ADDRESS" in line.upper() and "PRICE" in line.upper():
                header_idx = i
                break

        if header_idx is None:
            print(f"[redfin] Could not find CSV header for {city_name}, skipping")
            continue

        csv_text = "\n".join(lines[header_idx:])
        reader = csv.DictReader(io.StringIO(csv_text))

        count = 0
        for row in reader:
            try:
                address_street = row.get("ADDRESS", "").strip()
                city = row.get("CITY", "").strip()
                state = row.get("STATE OR PROVINCE", "").strip()
                zip_code = row.get("ZIP OR POSTAL CODE", "").strip()
                price_raw = row.get("PRICE", "0").strip()
                beds_raw = row.get("BEDS", "0").strip()
                baths_raw = row.get("BATHS", "0").strip()
                sqft_raw = row.get("SQUARE FEET", "").strip()
                dom_raw = row.get("DAYS ON MARKET", "0").strip()
                # The URL column has a long name with a parenthetical that Redfin
                # may change. Find it by partial match instead of exact string.
                url = ""
                for col_name in row:
                    if "URL" in col_name.upper() and "redfin" in col_name.lower():
                        url = row[col_name].strip()
                        break
                if not url:
                    url = row.get("URL (SEE https://www.redfin.com/buy-a-home/comparative-market-analysis FOR INFO ON PRICING)", "").strip()

                sale_type = row.get("SALE TYPE", "").strip()
                status = row.get("STATUS", "").strip()
                mls_num = row.get("MLS#", "").strip()

                # Skip non-active listings
                if status.lower() not in ("active", ""):
                    continue

                # Parse numeric fields safely
                price = int(float(price_raw)) if price_raw else 0
                beds = int(float(beds_raw)) if beds_raw else 0
                baths = float(baths_raw) if baths_raw else 0
                sqft = int(float(sqft_raw)) if sqft_raw else None
                dom = int(float(dom_raw)) if dom_raw else 0

                # Build full address
                full_address = f"{address_street}, {city}, {state} {zip_code}".strip()

                # Filter by ZIP
                if zip_code not in zips:
                    continue

                # De-dupe across overlapping region queries
                addr_key = full_address.lower().strip()
                if addr_key in seen_addresses:
                    continue
                seen_addresses.add(addr_key)

                # If no URL column found, try building one
                if not url:
                    url = ""

                listing = Listing(
                    id=f"redfin-{mls_num or full_address.replace(' ', '-').replace(',', '').lower()}",
                    address=full_address,
                    zip_code=zip_code,
                    list_price=price,
                    beds=beds,
                    baths=baths,
                    sqft=sqft,
                    days_on_market=dom,
                    price_drops=0,         # not in CSV, flagged later if needed
                    source="Redfin",
                    seller_name="",        # MLS listings don't show seller name
                    seller_email=None,     # not in CSV — contact via Redfin
                    seller_phone=None,
                    notes=f"Sale type: {sale_type}" if sale_type else "",
                    listing_url=url,
                )
                all_listings.append(listing)
                count += 1
            except (ValueError, KeyError) as e:
                continue  # skip malformed rows

        print(f"[redfin] {city_name}: {count} listings in target ZIPs")
        time.sleep(3)  # be polite between region queries

    print(f"[redfin] {len(all_listings)} total listings across all regions")
    return all_listings


def scan_craigslist(zips: set[str]) -> list[Listing]:
    """
    Craigslist Boston: https://boston.craigslist.org/search/reb
    Often has direct owner contact, but listings are noisy and email is
    proxied through CL's relay. Filter aggressively on keywords.
    """
    print(f"[craigslist] would scan — stub returning []")
    return []


def scan_forsalebyowner_com(zips: set[str]) -> list[Listing]:
    """forsalebyowner.com — similar pattern to fsbo.com."""
    print(f"[forsalebyowner_com] would scan — stub returning []")
    return []


SCANNERS = {
    "zillow_fsbo": scan_zillow_fsbo,
    "fsbo_com": scan_fsbo_com,
    "redfin": scan_redfin,
    "craigslist": scan_craigslist,
    "forsalebyowner_com": scan_forsalebyowner_com,
}


# ─────────────────────────── Filters & flags ────────────────────────────

def passes_criteria(lst: Listing) -> bool:
    if not (CRITERIA["min_price"] <= lst.list_price <= CRITERIA["max_price"]):
        return False
    if lst.beds < CRITERIA["min_beds"]:
        return False
    # Only apply DOM filter when we actually have DOM data (> 0).
    # FSBO.com and some Redfin rows don't provide it, so 0 means "unknown".
    if lst.days_on_market > 0 and lst.days_on_market < CRITERIA["min_days_on_market"]:
        return False
    if lst.zip_code not in TARGET_ZIPS:
        return False
    return True


def add_motivation_flags(lst: Listing) -> Listing:
    """Tag listings with signals that suggest seller motivation."""
    n = lst.notes.lower()
    flags = set(lst.flags)  # preserve any existing flags, use set to prevent dupes
    if lst.days_on_market > 90:
        flags.add("long_dom")
    if lst.price_drops >= 2:
        flags.add("multiple_drops")
    if any(k in n for k in ["estate", "probate", "inherited"]):
        flags.add("estate_sale")
    if any(k in n for k in ["relocat", "moving out of state", "transferred"]):
        flags.add("relocating")
    if any(k in n for k in ["tenant", "landlord", "rental"]):
        flags.add("tired_landlord")
    if any(k in n for k in ["cash", "as-is", "as is"]):
        flags.add("cash_preferred")
    if any(k in n for k in ["owner financ", "seller financ", "creative", "lease option", "rent to own"]):
        flags.add("creative_open")
    lst.flags = list(flags)
    return lst


# ─────────────────────────── Message generation ────────────────────────────

EMAIL_TEMPLATE = """Hi {first_name},

I came across your listing at {address} and wanted to reach out directly. I'm a local buyer working without a conventional agent, looking for a place I can purchase and hold long-term.

I want to be upfront: I can't meet the {list_price} asking price. Based on my numbers, I could move forward at around {offer_price} — a quick, clean close, no contingencies, no commissions on your side.

I know that's well below your ask, so completely understand if it's a non-starter. If there's any version of this that works for you — or if you'd consider owner financing or a lease-option structure at a different price point — I'd love to talk.

Either way, best of luck with the sale.

— Zach
"""

SMS_TEMPLATE = (
    "Hi {first_name}, saw your listing at {short_address}. Couldn't meet {list_price} "
    "but could do {offer_price} cash, quick close. Long shot but figured I'd ask. "
    "Open to owner financing too if that's of interest. — Zach"
)


def fmt_price(n: int) -> str:
    return f"${n:,}"


def draft_email(lst: Listing, discount_pct: int) -> dict:
    first_name = lst.seller_name.split()[0] if lst.seller_name else "there"
    return {
        "to": lst.seller_email,
        "subject": f"Interested in {lst.address}",
        "body": EMAIL_TEMPLATE.format(
            first_name=first_name,
            address=lst.address,
            list_price=fmt_price(lst.list_price),
            offer_price=fmt_price(lst.offer_price(discount_pct)),
        ),
    }


def draft_sms(lst: Listing, discount_pct: int) -> Optional[dict]:
    if not lst.seller_phone:
        return None
    first_name = lst.seller_name.split()[0] if lst.seller_name else "there"
    # Strip ZIP for SMS brevity
    short_address = re.sub(r",?\s*\d{5}\s*$", "", lst.address)
    return {
        "to": lst.seller_phone,
        "body": SMS_TEMPLATE.format(
            first_name=first_name,
            short_address=short_address,
            list_price=fmt_price(lst.list_price),
            offer_price=fmt_price(lst.offer_price(discount_pct)),
        ),
    }


# ─────────────────────────── Senders ────────────────────────────

def send_email(draft: dict) -> bool:
    """Send via SMTP. Reads creds from environment."""
    host = os.environ.get("SMTP_HOST")
    port = int(os.environ.get("SMTP_PORT", 587))
    user = os.environ.get("SMTP_USER")
    pw = os.environ.get("SMTP_PASS")
    if not all([host, user, pw]):
        print("  ✗ SMTP credentials missing (set SMTP_HOST, SMTP_USER, SMTP_PASS)")
        return False

    msg = MIMEMultipart()
    msg["From"] = user
    msg["To"] = draft["to"]
    msg["Subject"] = draft["subject"]
    msg.attach(MIMEText(draft["body"], "plain"))

    try:
        with smtplib.SMTP(host, port) as s:
            s.starttls()
            s.login(user, pw)
            s.send_message(msg)
        print(f"  ✓ Email sent to {draft['to']}")
        return True
    except Exception as e:
        print(f"  ✗ Email failed: {e}")
        return False


def send_sms(draft: dict) -> bool:
    """Send via Twilio. Reads creds from environment."""
    try:
        from twilio.rest import Client
    except ImportError:
        print("  ✗ twilio not installed (pip install twilio)")
        return False

    sid = os.environ.get("TWILIO_SID")
    token = os.environ.get("TWILIO_TOKEN")
    from_num = os.environ.get("TWILIO_FROM")
    if not all([sid, token, from_num]):
        print("  ✗ Twilio credentials missing")
        return False

    try:
        Client(sid, token).messages.create(
            body=draft["body"], from_=from_num, to=draft["to"]
        )
        print(f"  ✓ SMS sent to {draft['to']}")
        return True
    except Exception as e:
        print(f"  ✗ SMS failed: {e}")
        return False


# ─────────────────────────── Main flows ────────────────────────────

def cmd_scan():
    print(f"Scanning {len(SOURCES)} sources across {len(TARGET_ZIPS)} ZIP codes...")
    all_listings: list[Listing] = []
    for src in SOURCES:
        scanner = SCANNERS[src]
        try:
            found = scanner(TARGET_ZIPS)
            print(f"  {src}: {len(found)} listings")
            all_listings.extend(found)
        except Exception as e:
            print(f"  {src}: FAILED — {e}")
        time.sleep(2)  # be polite

    qualified = [add_motivation_flags(l) for l in all_listings if passes_criteria(l)]
    print(f"\n{len(qualified)} of {len(all_listings)} listings qualified.")

    # De-dupe against previously-seen leads
    previously_sent = set()
    if SENT_LOG.exists():
        previously_sent = {e["listing_id"] for e in json.loads(SENT_LOG.read_text())}
    qualified = [l for l in qualified if l.id not in previously_sent]
    print(f"{len(qualified)} new leads after de-duping against sent log.")

    # Generate drafts and write file the dashboard reads
    output = []
    for lst in qualified:
        email_draft = draft_email(lst, CRITERIA["discount_pct"]) if lst.seller_email else None
        output.append({
            "listing": asdict(lst),
            "email_draft": email_draft,
            "sms_draft": draft_sms(lst, CRITERIA["discount_pct"]),
        })
    LEADS_FILE.write_text(json.dumps(output, indent=2))
    print(f"\nWrote {LEADS_FILE}. Load it into the dashboard to review.")


def cmd_send(approved_path: str):
    """
    Read an approved.json file (exported from the dashboard) and actually send.
    Format:
        [{"listing_id": "L001", "channel": "email"|"sms"|"both",
          "email": {...}, "sms": {...}}]
    """
    approved = json.loads(Path(approved_path).read_text())
    log = []
    if SENT_LOG.exists():
        log = json.loads(SENT_LOG.read_text())

    already_sent_ids = {e["listing_id"] for e in log}

    for item in approved:
        lid = item["listing_id"]
        if lid in already_sent_ids:
            print(f"\n[{lid}] already in sent log — skipping")
            continue
        ch = item["channel"]
        print(f"\n[{lid}] sending via {ch}...")
        email_ok = sms_ok = None
        if ch in ("email", "both") and item.get("email"):
            email_ok = send_email(item["email"])
        if ch in ("sms", "both") and item.get("sms"):
            # Extra safety: prompt before each SMS due to TCPA risk
            print(f"  ! SMS to {item['sms']['to']} — proceed? (y/N): ", end="", flush=True)
            if input().strip().lower() == "y":
                sms_ok = send_sms(item["sms"])
            else:
                print("  - SMS skipped")
        log.append({
            "listing_id": lid,
            "sent_at": datetime.utcnow().isoformat(),
            "channel": ch,
            "email_ok": email_ok,
            "sms_ok": sms_ok,
        })
        time.sleep(1)  # rate limit

    SENT_LOG.write_text(json.dumps(log, indent=2))
    print(f"\nDone. Updated {SENT_LOG}.")


def cmd_test_fsbo(test_zip: str = "02139"):
    """
    Test just the FSBO.com scraper against a single ZIP code.
    Usage: python scanner.py test-fsbo [ZIP]
    Prints results to screen — doesn't write leads.json or send anything.
    """
    print(f"\n{'='*60}")
    print(f"  TEST MODE — scanning FSBO.com for ZIP {test_zip} only")
    print(f"{'='*60}\n")

    results = scan_fsbo_com({test_zip})

    print(f"\n{'='*60}")
    print(f"  RESULTS: {len(results)} listings found")
    print(f"{'='*60}")

    for lst in results:
        print(f"\n  ID:      {lst.id}")
        print(f"  Address: {lst.address}")
        print(f"  ZIP:     {lst.zip_code}")
        print(f"  Price:   {fmt_price(lst.list_price)}")
        print(f"  Beds:    {lst.beds}")
        print(f"  Baths:   {lst.baths}")
        print(f"  Sqft:    {lst.sqft or 'N/A'}")
        print(f"  Source:  {lst.source}")

    if not results:
        print("\n  No listings matched that ZIP. This is normal — FSBO.com")
        print("  typically has only 30-60 MA listings statewide, so most")
        print("  individual ZIPs will return 0. Try 'python scanner.py scan'")
        print("  to check all your target ZIPs at once.")

    print()


def cmd_test_redfin(test_zip: str = "02139"):
    """
    Test just the Redfin scraper against a single ZIP code.
    Usage: python scanner.py test-redfin [ZIP]
    """
    print(f"\n{'='*60}")
    print(f"  TEST MODE — scanning Redfin for ZIP {test_zip} only")
    print(f"{'='*60}\n")

    results = scan_redfin({test_zip})

    print(f"\n{'='*60}")
    print(f"  RESULTS: {len(results)} listings found")
    print(f"{'='*60}")

    for lst in results:
        print(f"\n  ID:      {lst.id}")
        print(f"  Address: {lst.address}")
        print(f"  ZIP:     {lst.zip_code}")
        print(f"  Price:   {fmt_price(lst.list_price)}")
        print(f"  Beds:    {lst.beds}")
        print(f"  Baths:   {lst.baths}")
        print(f"  Sqft:    {lst.sqft or 'N/A'}")
        print(f"  DOM:     {lst.days_on_market}d")
        print(f"  URL:     {lst.listing_url or 'N/A'}")

    if not results:
        print("\n  No listings matched that ZIP in the Redfin results.")
        print("  Try the full scan to check all target ZIPs.")

    print()


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    cmd = sys.argv[1]
    if cmd == "scan":
        cmd_scan()
    elif cmd == "send" and len(sys.argv) >= 3:
        cmd_send(sys.argv[2])
    elif cmd == "test-fsbo":
        test_zip = sys.argv[2] if len(sys.argv) >= 3 else "02139"
        cmd_test_fsbo(test_zip)
    elif cmd == "test-redfin":
        test_zip = sys.argv[2] if len(sys.argv) >= 3 else "02139"
        cmd_test_redfin(test_zip)
    else:
        print("Usage: python scanner.py scan | send approved.json | test-fsbo [ZIP] | test-redfin [ZIP]")
        sys.exit(1)
