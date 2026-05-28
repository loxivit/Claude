import React, { useState, useMemo, useRef, useCallback } from 'react';
import { Home, Mail, MessageSquare, Check, X, Edit3, Send, Archive, MapPin, DollarSign, Calendar, Filter, TrendingDown, AlertCircle, Upload, Download, FileText, ExternalLink } from 'lucide-react';

// ─── Demo data — shown until you load a real leads.json ───────────────
const MOCK_LISTINGS = [
  {
    id: 'L001',
    address: '47 Pearl St, Cambridge, MA 02139',
    listPrice: 825000,
    beds: 2,
    baths: 1,
    sqft: 980,
    daysOnMarket: 87,
    priceDrops: 2,
    source: 'Zillow FSBO',
    sellerName: 'Margaret Chen',
    sellerEmail: 'mchen.fsbo@gmail.com',
    sellerPhone: '+16175550142',
    notes: 'Listed by owner. Original 1920s details. Estate sale.',
    flags: ['estate_sale', 'long_dom'],
  },
  {
    id: 'L002',
    address: '12 Maple Ave, Brookline, MA 02446',
    listPrice: 1250000,
    beds: 3,
    baths: 2,
    sqft: 1640,
    daysOnMarket: 142,
    priceDrops: 3,
    source: 'FSBO.com',
    sellerName: 'Robert Patel',
    sellerEmail: 'rpatel.maple@outlook.com',
    sellerPhone: '+16175550178',
    notes: 'Owner relocating. Motivated. Tenant currently occupies.',
    flags: ['relocating', 'tired_landlord'],
  },
  {
    id: 'L003',
    address: '88 Forest Hills Rd, Jamaica Plain, MA 02130',
    listPrice: 695000,
    beds: 2,
    baths: 1,
    sqft: 1100,
    daysOnMarket: 34,
    priceDrops: 0,
    source: 'Craigslist',
    sellerName: 'D. Murphy',
    sellerEmail: 'dmurphy.fh@proton.me',
    sellerPhone: null,
    notes: 'Cash preferred. As-is. No agents.',
    flags: ['cash_preferred', 'as_is'],
  },
  {
    id: 'L004',
    address: '203 Beacon St #4, Somerville, MA 02143',
    listPrice: 549000,
    beds: 1,
    baths: 1,
    sqft: 720,
    daysOnMarket: 198,
    priceDrops: 4,
    source: 'Zillow FSBO',
    sellerName: 'Jin Park',
    sellerEmail: 'jpark203@yahoo.com',
    sellerPhone: '+16175550199',
    notes: 'Out-of-state owner. Open to creative offers.',
    flags: ['out_of_state', 'long_dom', 'creative_open'],
  },
  {
    id: 'L005',
    address: '15 Highland Way, Nashua, NH 03060',
    listPrice: 385000,
    beds: 3,
    baths: 2,
    sqft: 1420,
    daysOnMarket: 56,
    priceDrops: 1,
    source: 'FSBO.com',
    sellerName: 'Theresa Wozniak',
    sellerEmail: 'twozniak.nh@gmail.com',
    sellerPhone: '+16035550133',
    notes: 'Owner financing considered with adequate down.',
    flags: ['owner_financing_open'],
  },
];

const TEMPLATES = {
  email: {
    subject: 'Interested in {address}',
    body: `Hi {sellerName},

I came across your listing at {address} and wanted to reach out directly. I'm a local buyer working without a conventional agent, looking for a place I can purchase and hold long-term.

I want to be upfront: I can't meet the {listPrice} asking price. Based on my numbers, I could move forward at around {offerPrice} — a quick, clean close, no contingencies, no commissions on your side.

I know that's well below your ask, so completely understand if it's a non-starter. If there's any version of this that works for you — or if you'd consider owner financing or a lease-option structure at a different price point — I'd love to talk.

Either way, best of luck with the sale.

— Zach`,
  },
  sms: {
    body: `Hi {sellerName}, saw your listing at {address}. Couldn't meet {listPrice} but could do {offerPrice} cash, quick close. Long shot but figured I'd ask. Open to owner financing too if that's of interest. — Zach`,
  },
};

const FLAG_LABELS = {
  estate_sale: { label: 'Estate sale', tone: 'amber' },
  long_dom: { label: 'Long DOM', tone: 'amber' },
  multiple_drops: { label: 'Multiple drops', tone: 'amber' },
  relocating: { label: 'Relocating', tone: 'amber' },
  tired_landlord: { label: 'Tired landlord', tone: 'amber' },
  cash_preferred: { label: 'Cash preferred', tone: 'emerald' },
  as_is: { label: 'As-is', tone: 'emerald' },
  out_of_state: { label: 'Out-of-state', tone: 'amber' },
  creative_open: { label: 'Open to creative', tone: 'emerald' },
  owner_financing_open: { label: 'Owner-fin OK', tone: 'emerald' },
};

const fmt = (n) => '$' + n.toLocaleString();

// ─── Build a URL to view the listing on its source site ──────────
function buildListingUrl(listing) {
  // If a URL was provided directly (future-proofing), use it
  if (listing.listingUrl) return listing.listingUrl;

  const id = listing.id || '';
  const source = (listing.source || '').toLowerCase();

  // Scanner IDs look like "fsbo-cmp2tdqbh23hhs601mjq3n18h"
  if (source.includes('fsbo') && !source.includes('zillow')) {
    const slug = id.replace(/^fsbo-/, '');
    if (slug) return `https://fsbo.com/search/${slug}`;
  }

  // Zillow FSBO — search by address
  if (source.includes('zillow')) {
    const q = encodeURIComponent(listing.address);
    return `https://www.zillow.com/homes/${q}_rb/`;
  }

  // Redfin — search by address if no direct URL
  if (source.includes('redfin')) {
    const q = encodeURIComponent(listing.address);
    return `https://www.redfin.com/search#query=${q}`;
  }

  // Craigslist — no stable URLs from ID, link to search
  if (source.includes('craigslist')) {
    return 'https://boston.craigslist.org/search/reb';
  }

  // forsalebyowner.com
  if (source.includes('forsalebyowner')) {
    return 'https://www.forsalebyowner.com/';
  }

  // Fallback: Google the address
  return `https://www.google.com/search?q=${encodeURIComponent(listing.address + ' for sale')}`;
}

const fill = (template, listing, offerPct) => {
  const offerPrice = Math.round(listing.listPrice * (1 - offerPct / 100) / 1000) * 1000;
  const name = listing.sellerName ? listing.sellerName.split(' ')[0] : 'there';
  return template
    .replaceAll('{sellerName}', name)
    .replaceAll('{address}', listing.address)
    .replaceAll('{listPrice}', fmt(listing.listPrice))
    .replaceAll('{offerPrice}', fmt(offerPrice));
};

// ─── Transform scanner leads.json → dashboard shape ───────────────
function transformLeads(raw) {
  // leads.json from the scanner is an array of:
  //   { listing: {...}, email_draft: {...}, sms_draft: {...} }
  // The dashboard expects the flat listing shape.
  if (!Array.isArray(raw) || raw.length === 0) return [];
  
  // Check if it's already in dashboard format (has 'id' at top level)
  if (raw[0].id && raw[0].address) return raw;
  
  // Transform from scanner format
  return raw.map((item, idx) => {
    const l = item.listing || item;
    return {
      id: l.id || `SCAN-${idx}`,
      address: l.address || '',
      listPrice: l.list_price || l.listPrice || 0,
      beds: l.beds || 0,
      baths: l.baths || 0,
      sqft: l.sqft || 0,
      daysOnMarket: l.days_on_market || l.daysOnMarket || 0,
      priceDrops: l.price_drops || l.priceDrops || 0,
      source: l.source || 'unknown',
      sellerName: l.seller_name || l.sellerName || '',
      sellerEmail: l.seller_email || l.sellerEmail || null,
      sellerPhone: l.seller_phone || l.sellerPhone || null,
      notes: l.notes || '',
      flags: l.flags || [],
      listingUrl: l.listing_url || l.listingUrl || null,
    };
  });
}


export default function ReviewDashboard() {
  const [listings, setListings] = useState(MOCK_LISTINGS);
  const [isDemo, setIsDemo] = useState(true);
  const [sent, setSent] = useState([]);
  const [skipped, setSkipped] = useState([]);
  const [editingId, setEditingId] = useState(null);
  const [editedDrafts, setEditedDrafts] = useState({});
  const [discountPct, setDiscountPct] = useState(70);
  const [sourceFilter, setSourceFilter] = useState('all');
  const [view, setView] = useState('queue');
  const [loadError, setLoadError] = useState(null);
  const [loadSuccess, setLoadSuccess] = useState(null);
  const fileInputRef = useRef(null);

  const pending = useMemo(
    () => listings.filter(
      (l) => !sent.find((s) => s.id === l.id) && !skipped.includes(l.id)
    ),
    [listings, sent, skipped]
  );

  const filtered = useMemo(
    () => sourceFilter === 'all' ? pending : pending.filter((l) => l.source === sourceFilter),
    [pending, sourceFilter]
  );

  const sources = useMemo(
    () => ['all', ...new Set(listings.map((l) => l.source))],
    [listings]
  );

  const offerFor = (listing) =>
    Math.round(listing.listPrice * (1 - discountPct / 100) / 1000) * 1000;

  const getDraft = (listing, kind) => {
    const key = `${listing.id}-${kind}`;
    if (editedDrafts[key]) return editedDrafts[key];
    if (kind === 'email') {
      return {
        subject: fill(TEMPLATES.email.subject, listing, discountPct),
        body: fill(TEMPLATES.email.body, listing, discountPct),
      };
    }
    return { body: fill(TEMPLATES.sms.body, listing, discountPct) };
  };

  const updateDraft = (listing, kind, patch) => {
    const key = `${listing.id}-${kind}`;
    setEditedDrafts({
      ...editedDrafts,
      [key]: { ...getDraft(listing, kind), ...patch },
    });
  };

  const approve = (listing, channel) => {
    const emailDraft = getDraft(listing, 'email');
    const smsDraft = listing.sellerPhone ? getDraft(listing, 'sms') : null;
    setSent([
      ...sent,
      {
        id: listing.id,
        address: listing.address,
        sellerName: listing.sellerName,
        channel,
        offerPrice: offerFor(listing),
        listPrice: listing.listPrice,
        sentAt: new Date().toISOString(),
        email: emailDraft,
        sms: smsDraft,
      },
    ]);
    setEditingId(null);
  };

  const skip = (listing) => {
    setSkipped([...skipped, listing.id]);
    setEditingId(null);
  };

  // ─── File loading ───────────────────────────────────────────────
  const handleFileLoad = useCallback((e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoadError(null);
    setLoadSuccess(null);
    
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const raw = JSON.parse(ev.target.result);
        const transformed = transformLeads(raw);
        if (transformed.length === 0) {
          setLoadError('File parsed but contained no listings. Check the format.');
          return;
        }
        setListings(transformed);
        setIsDemo(false);
        setSent([]);
        setSkipped([]);
        setEditedDrafts({});
        setEditingId(null);
        setSourceFilter('all');
        setLoadSuccess(`Loaded ${transformed.length} leads from ${file.name}`);
        setTimeout(() => setLoadSuccess(null), 5000);
      } catch (err) {
        setLoadError(`Failed to parse ${file.name}: ${err.message}`);
      }
    };
    reader.readAsText(file);
    // Reset input so same file can be loaded again
    e.target.value = '';
  }, []);

  // ─── Export approved.json ───────────────────────────────────────
  const exportApproved = useCallback(() => {
    const approved = sent.map((s) => ({
      listing_id: s.id,
      channel: s.channel,
      email: s.email ? {
        to: listings.find(l => l.id === s.id)?.sellerEmail,
        subject: s.email.subject,
        body: s.email.body,
      } : null,
      sms: s.sms ? {
        to: listings.find(l => l.id === s.id)?.sellerPhone,
        body: s.sms.body,
      } : null,
    }));
    
    const blob = new Blob([JSON.stringify(approved, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'approved.json';
    a.click();
    URL.revokeObjectURL(url);
  }, [sent, listings]);

  const stats = {
    pending: pending.length,
    sent: sent.length,
    skipped: skipped.length,
    totalAsk: pending.reduce((s, l) => s + l.listPrice, 0),
    totalOffer: pending.reduce((s, l) => s + offerFor(l), 0),
  };

  return (
    <div className="min-h-screen" style={{ background: '#0E1116', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;700&family=Fraunces:opsz,wght@9..144,400;9..144,700;9..144,900&display=swap');
        .display { font-family: 'Fraunces', serif; font-feature-settings: 'ss01'; }
        .mono { font-family: 'JetBrains Mono', ui-monospace, monospace; }
        .card { background: #161B22; border: 1px solid #2A3038; }
        .card:hover { border-color: #3D4651; }
        .btn-primary { background: #D4FF3D; color: #0E1116; }
        .btn-primary:hover { background: #BEE82E; }
        .btn-ghost { background: transparent; color: #8B95A1; border: 1px solid #2A3038; }
        .btn-ghost:hover { color: #E4E9F0; border-color: #3D4651; }
        .btn-danger { background: transparent; color: #FF6B6B; border: 1px solid #4A2A2A; }
        .btn-danger:hover { background: #2A1818; }
        .tag-amber { background: #2A2010; color: #E8C56C; border: 1px solid #4A3A18; }
        .tag-emerald { background: #102A1F; color: #6CE8A8; border: 1px solid #1A4A35; }
        textarea, input[type="text"], input[type="number"] { background: #0E1116; color: #E4E9F0; border: 1px solid #2A3038; }
        textarea:focus, input:focus { outline: none; border-color: #D4FF3D; }
        .drop-zone { border: 2px dashed #2A3038; transition: all 0.2s; }
        .drop-zone:hover { border-color: #D4FF3D; background: rgba(212,255,61,0.03); }
        .fade-in { animation: fadeIn 0.3s ease; }
        @keyframes fadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }
        .toast { animation: slideIn 0.3s ease, fadeOut 0.3s ease 4.7s forwards; }
        @keyframes slideIn { from { transform: translateY(-10px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
        @keyframes fadeOut { from { opacity: 1; } to { opacity: 0; } }
      `}</style>

      {/* Hidden file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json"
        onChange={handleFileLoad}
        style={{ display: 'none' }}
      />

      {/* Toast notifications */}
      {loadSuccess && (
        <div className="toast fixed top-4 left-1/2 -translate-x-1/2 z-50 px-5 py-3 text-xs mono flex items-center gap-2"
             style={{ background: '#102A1F', color: '#6CE8A8', border: '1px solid #1A4A35' }}>
          <Check size={14} /> {loadSuccess}
        </div>
      )}
      {loadError && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 px-5 py-3 text-xs mono flex items-center gap-2 fade-in"
             style={{ background: '#2A1818', color: '#FF6B6B', border: '1px solid #4A2A2A', cursor: 'pointer' }}
             onClick={() => setLoadError(null)}>
          <AlertCircle size={14} /> {loadError} <span style={{ color: '#5B6470' }}>(click to dismiss)</span>
        </div>
      )}

      {/* Header */}
      <div className="border-b" style={{ borderColor: '#2A3038' }}>
        <div className="max-w-6xl mx-auto px-6 py-5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 flex items-center justify-center" style={{ background: '#D4FF3D', color: '#0E1116' }}>
              <Home size={18} strokeWidth={2.5} />
            </div>
            <div>
              <div className="display text-xl" style={{ color: '#E4E9F0', letterSpacing: '-0.02em' }}>
                Lowball <span style={{ fontStyle: 'italic', color: '#D4FF3D' }}>/</span> Review Queue
              </div>
              <div className="text-xs" style={{ color: '#5B6470' }}>Greater Boston FSBO outreach · semi-automated</div>
            </div>
          </div>
          <div className="flex gap-2 items-center">
            {/* Load / Export buttons */}
            <button
              onClick={() => fileInputRef.current?.click()}
              className="btn-ghost px-3 py-1.5 text-xs uppercase tracking-wider flex items-center gap-2 transition"
              title="Load leads.json from scanner"
            >
              <Upload size={12} /> Load leads.json
            </button>
            {sent.length > 0 && (
              <button
                onClick={exportApproved}
                className="btn-ghost px-3 py-1.5 text-xs uppercase tracking-wider flex items-center gap-2 transition fade-in"
                style={{ borderColor: '#1A4A35', color: '#6CE8A8' }}
                title="Export approved leads for the scanner to send"
              >
                <Download size={12} /> Export approved
              </button>
            )}
            <div className="w-px h-6 mx-1" style={{ background: '#2A3038' }}></div>
            <button
              onClick={() => setView('queue')}
              className="px-3 py-1.5 text-xs uppercase tracking-wider transition"
              style={{
                background: view === 'queue' ? '#D4FF3D' : 'transparent',
                color: view === 'queue' ? '#0E1116' : '#8B95A1',
                border: view === 'queue' ? '1px solid #D4FF3D' : '1px solid #2A3038',
              }}
            >
              Queue ({stats.pending})
            </button>
            <button
              onClick={() => setView('sent')}
              className="px-3 py-1.5 text-xs uppercase tracking-wider transition"
              style={{
                background: view === 'sent' ? '#D4FF3D' : 'transparent',
                color: view === 'sent' ? '#0E1116' : '#8B95A1',
                border: view === 'sent' ? '1px solid #D4FF3D' : '1px solid #2A3038',
              }}
            >
              Sent ({stats.sent})
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-6 py-8">
        {/* Stat strip */}
        <div className="grid grid-cols-4 gap-3 mb-6">
          <div className="card p-4">
            <div className="text-xs uppercase tracking-wider mb-1" style={{ color: '#5B6470' }}>Pending</div>
            <div className="display text-3xl" style={{ color: '#E4E9F0' }}>{stats.pending}</div>
          </div>
          <div className="card p-4">
            <div className="text-xs uppercase tracking-wider mb-1" style={{ color: '#5B6470' }}>Sent</div>
            <div className="display text-3xl" style={{ color: '#D4FF3D' }}>{stats.sent}</div>
          </div>
          <div className="card p-4">
            <div className="text-xs uppercase tracking-wider mb-1" style={{ color: '#5B6470' }}>Total ask</div>
            <div className="display text-2xl" style={{ color: '#E4E9F0' }}>{fmt(stats.totalAsk)}</div>
          </div>
          <div className="card p-4">
            <div className="text-xs uppercase tracking-wider mb-1" style={{ color: '#5B6470' }}>Your offers</div>
            <div className="display text-2xl flex items-baseline gap-2" style={{ color: '#D4FF3D' }}>
              {fmt(stats.totalOffer)}
              <span className="text-xs" style={{ color: '#FF6B6B' }}>
                <TrendingDown size={12} className="inline" /> {discountPct}%
              </span>
            </div>
          </div>
        </div>

        {/* Controls */}
        <div className="card p-4 mb-6 flex items-center gap-6">
          <div className="flex items-center gap-3">
            <span className="text-xs uppercase tracking-wider" style={{ color: '#5B6470' }}>Discount</span>
            <input
              type="range"
              min="20"
              max="80"
              value={discountPct}
              onChange={(e) => setDiscountPct(+e.target.value)}
              style={{ accentColor: '#D4FF3D' }}
              className="w-40"
            />
            <span className="mono text-sm font-bold" style={{ color: '#D4FF3D' }}>{discountPct}%</span>
          </div>
          <div className="h-6 w-px" style={{ background: '#2A3038' }}></div>
          <div className="flex items-center gap-3">
            <Filter size={14} style={{ color: '#5B6470' }} />
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="mono text-xs px-2 py-1"
              style={{ background: '#0E1116', color: '#E4E9F0', border: '1px solid #2A3038' }}
            >
              {sources.map((s) => (
                <option key={s} value={s}>{s === 'all' ? 'All sources' : s}</option>
              ))}
            </select>
          </div>
          <div className="ml-auto flex items-center gap-2 text-xs" style={{ color: isDemo ? '#E8C56C' : '#6CE8A8' }}>
            <AlertCircle size={14} />
            <span>{isDemo ? 'Demo data — load leads.json to use real listings' : `Live data · ${listings.length} leads loaded`}</span>
          </div>
        </div>

        {/* Queue view */}
        {view === 'queue' && (
          <div className="space-y-4">
            {filtered.length === 0 && (
              <div className="card p-12 text-center">
                <Archive size={32} style={{ color: '#5B6470' }} className="mx-auto mb-3" />
                <div className="display text-xl mb-1" style={{ color: '#E4E9F0' }}>Queue empty</div>
                <div className="text-sm mb-6" style={{ color: '#5B6470' }}>Run the scanner to populate new listings.</div>
                
                {/* Drop zone for loading leads */}
                <div
                  className="drop-zone p-8 mx-auto max-w-md cursor-pointer"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => { e.preventDefault(); e.currentTarget.style.borderColor = '#D4FF3D'; }}
                  onDragLeave={(e) => { e.currentTarget.style.borderColor = '#2A3038'; }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.currentTarget.style.borderColor = '#2A3038';
                    const file = e.dataTransfer.files?.[0];
                    if (file) {
                      // Simulate file input change
                      const dt = new DataTransfer();
                      dt.items.add(file);
                      fileInputRef.current.files = dt.files;
                      fileInputRef.current.dispatchEvent(new Event('change', { bubbles: true }));
                    }
                  }}
                >
                  <FileText size={24} style={{ color: '#5B6470' }} className="mx-auto mb-3" />
                  <div className="text-xs mono" style={{ color: '#8B95A1' }}>
                    Drop <span style={{ color: '#D4FF3D' }}>leads.json</span> here or click to browse
                  </div>
                  <div className="text-xs mt-2" style={{ color: '#3D4651' }}>
                    Generated by: python scanner.py scan
                  </div>
                </div>
              </div>
            )}

            {filtered.map((listing) => {
              const isEditing = editingId === listing.id;
              const emailDraft = getDraft(listing, 'email');
              const smsDraft = listing.sellerPhone ? getDraft(listing, 'sms') : null;
              const offer = offerFor(listing);

              return (
                <div key={listing.id} className="card transition fade-in">
                  {/* Listing header */}
                  <div className="p-5 border-b" style={{ borderColor: '#2A3038' }}>
                    <div className="flex items-start justify-between gap-6">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-2">
                          <MapPin size={14} style={{ color: '#D4FF3D' }} />
                          <span className="display text-lg" style={{ color: '#E4E9F0' }}>{listing.address}</span>
                        </div>
                        <div className="flex items-center gap-4 text-xs mb-3 flex-wrap" style={{ color: '#8B95A1' }}>
                          <span>{listing.beds} bd · {listing.baths} ba{listing.sqft ? ` · ${listing.sqft.toLocaleString()} sqft` : ''}</span>
                          {listing.daysOnMarket > 0 && (
                            <>
                              <span>·</span>
                              <span className="flex items-center gap-1"><Calendar size={11} />{listing.daysOnMarket}d on market</span>
                            </>
                          )}
                          {listing.priceDrops > 0 && (
                            <>
                              <span>·</span>
                              <span style={{ color: '#FF6B6B' }}>{listing.priceDrops} price drop{listing.priceDrops > 1 ? 's' : ''}</span>
                            </>
                          )}
                          <span>·</span>
                          <span className="mono">{listing.source}</span>
                        </div>
                        {listing.flags && listing.flags.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 mb-3">
                            {listing.flags.map((f) => (
                              <span key={f} className={`px-2 py-0.5 text-xs tag-${(FLAG_LABELS[f] || { tone: 'amber' }).tone}`}>
                                {(FLAG_LABELS[f] || { label: f }).label}
                              </span>
                            ))}
                          </div>
                        )}
                        {listing.notes && (
                          <div className="text-xs italic" style={{ color: '#8B95A1' }}>"{listing.notes}"</div>
                        )}
                      </div>

                      <div className="text-right">
                        <div className="text-xs uppercase tracking-wider mb-1" style={{ color: '#5B6470' }}>Listed</div>
                        <div className="display text-2xl mb-2" style={{ color: '#E4E9F0' }}>{fmt(listing.listPrice)}</div>
                        <div className="text-xs uppercase tracking-wider mb-1" style={{ color: '#5B6470' }}>Your offer</div>
                        <div className="display text-2xl" style={{ color: '#D4FF3D' }}>{fmt(offer)}</div>
                      </div>
                    </div>
                  </div>

                  {/* Drafts */}
                  <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-5">
                    {/* Email */}
                    <div>
                      <div className="flex items-center gap-2 mb-3">
                        <Mail size={14} style={{ color: listing.sellerEmail ? '#D4FF3D' : '#3D4651' }} />
                        <span className="text-xs uppercase tracking-wider" style={{ color: '#8B95A1' }}>
                          Email — primary {!listing.sellerEmail && '(no email on file)'}
                        </span>
                      </div>
                      {listing.sellerEmail ? (
                        <>
                          <div className="text-xs mb-2 mono" style={{ color: '#5B6470' }}>To: {listing.sellerEmail}</div>
                          {isEditing ? (
                            <>
                              <input
                                type="text"
                                value={emailDraft.subject}
                                onChange={(e) => updateDraft(listing, 'email', { subject: e.target.value })}
                                className="w-full px-3 py-2 text-sm mb-2"
                              />
                              <textarea
                                value={emailDraft.body}
                                onChange={(e) => updateDraft(listing, 'email', { body: e.target.value })}
                                className="w-full px-3 py-2 text-xs leading-relaxed"
                                style={{ height: '14rem' }}
                              />
                            </>
                          ) : (
                            <>
                              <div className="text-sm font-medium mb-2" style={{ color: '#E4E9F0' }}>{emailDraft.subject}</div>
                              <pre className="text-xs whitespace-pre-wrap leading-relaxed" style={{ color: '#B8C0CC', fontFamily: 'inherit' }}>{emailDraft.body}</pre>
                            </>
                          )}
                        </>
                      ) : (
                        <div className="p-3 text-xs italic" style={{ color: '#5B6470', background: '#0E1116', border: '1px dashed #2A3038' }}>
                          No email address on file. Check the listing on {listing.source} for contact info.
                        </div>
                      )}
                    </div>

                    {/* SMS */}
                    <div>
                      <div className="flex items-center gap-2 mb-3">
                        <MessageSquare size={14} style={{ color: smsDraft ? '#D4FF3D' : '#3D4651' }} />
                        <span className="text-xs uppercase tracking-wider" style={{ color: '#8B95A1' }}>
                          SMS — fallback {!smsDraft && '(no phone on file)'}
                        </span>
                      </div>
                      {smsDraft ? (
                        <>
                          <div className="text-xs mb-2 mono" style={{ color: '#5B6470' }}>To: {listing.sellerPhone}</div>
                          {isEditing ? (
                            <textarea
                              value={smsDraft.body}
                              onChange={(e) => updateDraft(listing, 'sms', { body: e.target.value })}
                              className="w-full px-3 py-2 text-xs leading-relaxed"
                              style={{ height: '14rem' }}
                            />
                          ) : (
                            <div className="p-3 text-xs leading-relaxed" style={{ background: '#0E1116', color: '#B8C0CC', border: '1px solid #2A3038' }}>
                              {smsDraft.body}
                            </div>
                          )}
                          <div className="text-xs mt-2 mono" style={{ color: '#5B6470' }}>
                            {smsDraft.body.length} chars · {Math.ceil(smsDraft.body.length / 160)} segment{Math.ceil(smsDraft.body.length / 160) > 1 ? 's' : ''}
                          </div>
                        </>
                      ) : (
                        <div className="p-3 text-xs italic" style={{ color: '#5B6470', background: '#0E1116', border: '1px dashed #2A3038' }}>
                          No phone number — email only for this lead.
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="px-5 py-4 border-t flex items-center justify-between flex-wrap gap-2" style={{ borderColor: '#2A3038' }}>
                    <button
                      onClick={() => setEditingId(isEditing ? null : listing.id)}
                      className="btn-ghost px-3 py-1.5 text-xs uppercase tracking-wider flex items-center gap-2 transition"
                    >
                      <Edit3 size={12} />
                      {isEditing ? 'Done editing' : 'Edit drafts'}
                    </button>
                    <div className="flex items-center gap-2">
                      <a
                        href={buildListingUrl(listing)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-ghost px-3 py-1.5 text-xs uppercase tracking-wider flex items-center gap-2 transition no-underline"
                        style={{ textDecoration: 'none' }}
                      >
                        <ExternalLink size={12} /> View listing
                      </a>
                      <button
                        onClick={() => skip(listing)}
                        className="btn-danger px-3 py-1.5 text-xs uppercase tracking-wider flex items-center gap-2 transition"
                      >
                        <X size={12} /> Skip
                      </button>
                      {listing.sellerEmail && (
                        <button
                          onClick={() => approve(listing, 'email')}
                          className="btn-ghost px-3 py-1.5 text-xs uppercase tracking-wider flex items-center gap-2 transition"
                        >
                          <Mail size={12} /> Email only
                        </button>
                      )}
                      <button
                        onClick={() => approve(listing, smsDraft && listing.sellerEmail ? 'both' : listing.sellerEmail ? 'email' : 'sms')}
                        disabled={!listing.sellerEmail && !smsDraft}
                        className="btn-primary px-4 py-1.5 text-xs uppercase tracking-wider flex items-center gap-2 transition font-bold disabled:opacity-30 disabled:cursor-not-allowed"
                      >
                        <Send size={12} /> 
                        {listing.sellerEmail && smsDraft ? 'Send both' : listing.sellerEmail ? 'Send email' : smsDraft ? 'Send SMS' : 'No contact'}
                        <Check size={12} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Sent log */}
        {view === 'sent' && (
          <div className="space-y-3">
            {sent.length === 0 ? (
              <div className="card p-12 text-center">
                <Send size={32} style={{ color: '#5B6470' }} className="mx-auto mb-3" />
                <div className="display text-xl mb-1" style={{ color: '#E4E9F0' }}>Nothing sent yet</div>
                <div className="text-sm" style={{ color: '#5B6470' }}>Approved messages will appear here.</div>
              </div>
            ) : (
              <>
                {sent.map((s) => (
                  <div key={s.id} className="card p-4 flex items-center gap-4 fade-in">
                    <div className="w-2 h-2 rounded-full" style={{ background: '#D4FF3D' }}></div>
                    <div className="flex-1">
                      <div className="text-sm" style={{ color: '#E4E9F0' }}>{s.address}</div>
                      <div className="text-xs mono" style={{ color: '#5B6470' }}>
                        {s.sellerName || 'Unknown seller'} · {new Date(s.sentAt).toLocaleString()} · via {s.channel}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs" style={{ color: '#5B6470' }}>{fmt(s.listPrice)} → <span style={{ color: '#D4FF3D' }}>{fmt(s.offerPrice)}</span></div>
                    </div>
                  </div>
                ))}
                
                {/* Export button at bottom of sent list */}
                <div className="pt-4 flex justify-center">
                  <button
                    onClick={exportApproved}
                    className="btn-primary px-6 py-2.5 text-xs uppercase tracking-wider flex items-center gap-2 transition font-bold"
                  >
                    <Download size={14} /> Export approved.json for scanner
                  </button>
                </div>
                <div className="text-center text-xs mono pt-1" style={{ color: '#3D4651' }}>
                  Then run: python scanner.py send approved.json
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
