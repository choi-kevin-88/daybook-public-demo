(() => {
  'use strict';
  // Only the account-enabled preview injects this navigation.
  const accountNav = document.querySelector('nav[aria-label="Account"]');
  if (accountNav) {
    accountNav.setAttribute('aria-live', 'polite');
    fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Account status unavailable');
        const profile = await response.json();
        if (!profile.user) return;
        const status = document.createElement('span');
        status.textContent = `Signed in as ${profile.user.username} · `;
        const checkout = document.createElement('a');
        checkout.href = '/checkout'; checkout.textContent = 'Test checkout';
        const logout = document.createElement('button');
        logout.type = 'button'; logout.className = 'small-button'; logout.textContent = 'Sign out';
        logout.addEventListener('click', async () => {
          logout.disabled = true;
          try {
            const result = await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': profile.csrfToken }, body: '{}' });
            if (!result.ok) throw new Error('Sign-out failed');
            location.reload();
          } catch { logout.disabled = false; logout.textContent = 'Retry sign out'; }
        });
        accountNav.replaceChildren(status, checkout, document.createTextNode(' '), logout);
      }).catch(() => {
        const status = document.createElement('span'); status.textContent = ' · Account status unavailable; refresh to retry.';
        accountNav.append(status);
      });
  }
  const SAMPLE_FEED = window.DAYBOOK_CUSTOMER_FEED || {};
  const RESEARCH_FEED = window.DAYBOOK_RESEARCH_FEED && window.DAYBOOK_RESEARCH_FEED.schema_version === 1 && Array.isArray(window.DAYBOOK_RESEARCH_FEED.cards)
    ? window.DAYBOOK_RESEARCH_FEED : null;
  let CUSTOMER_FEED = SAMPLE_FEED;
  let USING_RESEARCH_FEED = false;
  let FEED = [];
  let state;
  function normalizeFeed(feed) {
    return feed && feed.schema_version === 1 && Array.isArray(feed.cards)
      ? feed.cards.map((story, index) => {
      const id = story.id || `research-${index + 1}-${story.ticker || 'item'}`;
      let sourceLabel = story.label || story.source_name;
      if (!sourceLabel) {
        try { sourceLabel = new URL(story.source_url, location.href).hostname || 'Fictional source record'; }
        catch { sourceLabel = 'Source record'; }
      }
      return ({
      ...story,
      id,
      ticker: String(story.ticker || '').toUpperCase(),
      company: story.company || story.ticker,
      kind: ['filing', 'earnings', 'company', 'market'].includes(story.kind) ? story.kind : 'company',
      label: sourceLabel,
      headline: story.headline || story.what_happened,
      happened: story.what_happened,
      why: story.why_it_matters,
      sourceUrl: story.source_url,
      publishedAt: story.published_at,
      checkedAt: story.last_checked_at,
      sourceId: story.sourceId || story.id || id,
      fictional: feed.fictional === true
    });}) : [];
  }
  const MAX_FREE = 6;
  const MAX_PAID = 15;
  const MAX_SAVED = 10;
  const STORAGE_KEY = 'daybook.customer-library.demo.v1';
  const MAX_SOURCE_AGE_MS = 24 * 60 * 60 * 1000;
  const MAX_SEC_CHECK_AGE_MS = 60 * 60 * 1000;
  const paidDemoRoute = location.pathname.endsWith('/paid-demo.html') || new URLSearchParams(location.search).get('demo') === 'paid';
  state = { paid: paidDemoRoute, freeFavorite: null, saved: [], priority: [], quiet: false, researchMode: false, listView: false, sampleFollowed: false };
  const $ = (id) => document.getElementById(id);
  const allowedTickers = () => new Set(FEED.map((story) => story.ticker));
  const sourceRanks = { filing: 0, earnings: 1, company: 2, market: 3 };
  FEED = normalizeFeed(SAMPLE_FEED);

  function setResearchMode(enabled) {
    if (enabled && !RESEARCH_FEED) {
      announce('No reviewed researcher snapshot has been loaded.');
      return;
    }
    state.researchMode = Boolean(enabled);
    state.quiet = false;
    CUSTOMER_FEED = state.researchMode ? RESEARCH_FEED : SAMPLE_FEED;
    USING_RESEARCH_FEED = state.researchMode;
    FEED = normalizeFeed(CUSTOMER_FEED);
    render();
    announce(state.researchMode
      ? `Research snapshot loaded: ${FEED.length} sourced stories. Coverage status shows any gaps.`
      : 'Fictional walkthrough loaded. Sample records are invented.');
  }

  function loadSaved() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      if (!parsed || typeof parsed !== 'object') return;
      state.saved = [...new Set((Array.isArray(parsed.saved) ? parsed.saved : []).filter((x) => allowedTickers().has(x)))].slice(0, MAX_SAVED);
      state.priority = [...new Set((Array.isArray(parsed.priority) ? parsed.priority : []).filter((x) => state.saved.includes(x)))];
    } catch { state.saved = []; state.priority = []; }
  }

  function saveSaved() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ saved: state.saved.slice(0, MAX_SAVED), priority: state.priority })); }
    catch { announce('This browser could not save the demo watchlist.'); }
  }

  function announce(message) { $('live-status').textContent = message; }

  function timeLabel(iso) {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? 'Time unavailable' : new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(date);
  }

  function text(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = value;
    return node;
  }

  function makeButton(label, className, onClick) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = className; button.textContent = label;
    button.addEventListener('click', onClick);
    return button;
  }

  function sourceState(story, now = Date.now()) {
    const checked = Date.parse(story.checkedAt || '');
    if (!Number.isFinite(checked)) return 'missing';
    const sourceAgeLimit = USING_RESEARCH_FEED ? MAX_SEC_CHECK_AGE_MS : MAX_SOURCE_AGE_MS;
    if (checked > now || now - checked > sourceAgeLimit) return 'stale';
    return 'current';
  }

  function renderCoverage() {
    const node = $('source-coverage');
    if (!USING_RESEARCH_FEED) {
      node.className = 'source-coverage sample-current';
      node.replaceChildren(text('strong', '', 'Research stories use demo data. The separate OpenTrader quote widget displays prices delayed 15 minutes.'));
      return;
    }
    const total = FEED.length;
    const current = FEED.filter((story) => sourceState(story) === 'current').length;
    const stale = FEED.filter((story) => sourceState(story) === 'stale').length;
    const missing = total - current - stale;
    const snapshotTime = Date.parse(CUSTOMER_FEED.as_of || '');
    const snapshotStale = !Number.isFinite(snapshotTime) || snapshotTime > Date.now() || Date.now() - snapshotTime > MAX_SOURCE_AGE_MS;
    const coverageByTicker = Object.entries(CUSTOMER_FEED.coverage || {});
    const secChecks = CUSTOMER_FEED.coverage_checks?.sec_filings || {};
    const checkedStatus = (ticker, value, category) => {
      const normalized = String(value).toLowerCase();
      if (category === 'sec_filings' && normalized === 'current') {
        const checkedAt = Date.parse(secChecks[ticker]?.last_checked_at || '');
        if (!Number.isFinite(checkedAt)) return 'missing';
        if (checkedAt > Date.now() || Date.now() - checkedAt > MAX_SEC_CHECK_AGE_MS) return 'stale';
      } else if (snapshotStale && normalized === 'current') return 'stale';
      return normalized;
    };
    const categoryStates = [['SEC filings', 'sec_filings'], ['news', 'news'], ['market', 'market'], ['social', 'social']].map(([label, category]) => {
      const states = coverageByTicker.map(([ticker, sources]) => {
        if (!sources || !Object.hasOwn(sources, category)) return 'not supplied';
        return checkedStatus(ticker, sources[category], category);
      });
      const currentCount = states.filter((value) => value === 'current').length;
      const missingCount = states.filter((value) => value === 'missing').length;
      const staleCount = states.filter((value) => value === 'stale').length;
      const state = currentCount && (missingCount || staleCount)
        ? `partial (${currentCount} current, ${missingCount + staleCount} stale/missing)`
        : missingCount ? 'missing' : staleCount ? 'stale' : currentCount ? 'current' : 'not supplied';
      return `${label}: ${state}`;
    });
    const coverageGap = categoryStates.some((item) => /: (stale|missing|partial|not supplied)/.test(item));
    const stateName = stale || missing || coverageGap ? 'needs-attention' : 'sample-current';
    node.className = `source-coverage ${stateName}`;
    const label = USING_RESEARCH_FEED
      ? `Research snapshot · ${total} verified ${total === 1 ? 'story' : 'stories'} · ${coverageGap ? 'coverage gaps present' : 'coverage checks current'}`
      : stale || missing
        ? `Coverage needs attention · ${stale} stale · ${missing} missing check times`
        : coverageGap
          ? `Coverage gaps · ${current}/${total} story checks within 24 hours`
          : `Sample coverage · ${current}/${total} source records checked within 24 hours`;
    const categoryStatus = categoryStates.join(' · ');
    const asOf = CUSTOMER_FEED.as_of ? `Feed snapshot as of ${timeLabel(CUSTOMER_FEED.as_of)}` : 'Feed snapshot time missing';
    const nature = USING_RESEARCH_FEED ? 'reviewed research snapshot; no live polling' : 'fictional snapshot only; sources are not polled live';
    node.replaceChildren(text('strong', '', label), text('span', 'coverage-categories', `${categoryStatus} · ${asOf} · ${nature}.`));
    const checks = Object.entries(secChecks).sort(([a], [b]) => a.localeCompare(b));
    if (checks.length) {
      const detail = document.createElement('details'); detail.className = 'coverage-check-details';
      const summary = document.createElement('summary'); summary.textContent = 'SEC filing check times and scope';
      const list = document.createElement('ul');
      for (const [ticker, checkInfo] of checks) {
        const item = document.createElement('li');
        const checkedAt = checkInfo.last_checked_at;
        const tickerLabel = text('strong', '', `${ticker} · `);
        const time = document.createElement(checkedAt ? 'time' : 'span');
        if (checkedAt) time.dateTime = checkedAt;
        time.textContent = checkedAt ? `Checked ${timeLabel(checkedAt)}` : 'Check time missing';
        const count = Number.isInteger(checkInfo.recent_24h_count) ? ` · ${checkInfo.recent_24h_count} selected filings in prior 24h` : '';
        const note = text('span', '', `${count} · ${checkInfo.scope || 'Scope unavailable'}`);
        item.append(tickerLabel, time, note);
        list.append(item);
      }
      detail.append(summary, list);
      node.append(detail);
    }
  }

  function getStories() {
    if (state.quiet) return [];
    let stories = FEED.filter((x) => x && x.material === true && x.id && x.ticker && x.sourceId && x.publishedAt && x.checkedAt && x.headline && x.happened && x.why);
    if ($('watchlist-filter').checked) {
      const selected = state.paid ? state.saved : (state.freeFavorite ? [state.freeFavorite] : []);
      stories = stories.filter((x) => selected.includes(x.ticker));
    }
    const mode = $('sort-by').value;
    return stories.slice().sort((a, b) => {
      if (mode === 'newest') return b.publishedAt.localeCompare(a.publishedAt);
      if (mode === 'checked') return b.checkedAt.localeCompare(a.checkedAt);
      if (mode === 'ticker') return a.ticker.localeCompare(b.ticker);
      return (sourceRanks[a.kind] ?? 9) - (sourceRanks[b.kind] ?? 9) || b.publishedAt.localeCompare(a.publishedAt);
    });
  }

  function sourceRecord(story) {
    const details = document.createElement('details');
    details.className = 'source-record'; details.id = `source-${story.id}`;
    const summary = document.createElement('summary'); summary.textContent = story.fictional ? 'Fictional source record' : 'Source review details';
    const sourceName = text('p', '', `${story.label} · ${story.ticker}`);
    const sourceTimes = text('p', '', `Published ${timeLabel(story.publishedAt)} · Checked ${timeLabel(story.checkedAt)}`);
    const note = text('p', '', story.fictional
      ? `Demo record ${story.sourceId}. Invented for this preview; not an external publication or a real company disclosure.`
      : `Researcher-projected customer feed record ${story.sourceId}. Verify the original disclosure at the source link above.`);
    details.append(summary, sourceName, sourceTimes, note);
    return details;
  }

  function actionControls(story, status) {
    const controls = document.createElement('div'); controls.className = 'card-controls';
    if (!state.paid) {
      const selected = state.freeFavorite === story.ticker;
      const label = selected ? 'Remove favorite' : (state.freeFavorite ? `Replace favorite with ${story.ticker}` : 'Favorite this stock');
      controls.append(makeButton(label, 'small-button', () => {
        state.freeFavorite = selected ? null : story.ticker;
        state.sampleFollowed = state.freeFavorite === 'ALFA';
        announce(state.freeFavorite ? `${story.ticker} is your temporary favorite. It clears when this page reloads.` : 'Temporary favorite cleared.');
        render();
      }));
      return controls;
    }
    const saved = state.saved.includes(story.ticker);
    controls.append(makeButton(saved ? 'Remove saved stock' : 'Save stock', 'small-button', () => {
      if (saved) {
        state.saved = state.saved.filter((x) => x !== story.ticker);
        state.priority = state.priority.filter((x) => x !== story.ticker);
        saveSaved(); announce(`${story.ticker} removed from this browser's demo watchlist.`);
      } else if (state.saved.length >= MAX_SAVED) {
        announce('The paid demo watchlist is full at 10 stocks.');
      } else {
        state.saved.push(story.ticker); saveSaved(); announce(`${story.ticker} saved in this browser.`);
      }
      render();
    }));
    if (saved) {
      const priority = state.priority.includes(story.ticker);
      controls.append(makeButton(priority ? 'Remove Priority' : 'Mark Priority', 'small-button priority', () => {
        state.priority = priority ? state.priority.filter((x) => x !== story.ticker) : [...state.priority, story.ticker];
        saveSaved(); announce(priority ? `${story.ticker} Priority cleared.` : `${story.ticker} marked Priority in this demo.`); render();
      }));
    }
    status.textContent = saved ? (state.priority.includes(story.ticker) ? 'Saved · Priority' : 'Saved in this browser') : '';
    return controls;
  }

  function card(story) {
    const article = document.createElement('article'); article.className = 'story-card';
    const top = document.createElement('div'); top.className = 'story-top';
    const identity = document.createElement('div'); identity.append(text('span', 'ticker', story.ticker), text('span', 'company-name', ` · ${story.company}`));
    const type = text('span', `story-type ${story.kind === 'market' ? 'market' : ''}`, story.kind === 'market' ? 'Market data' : story.kind === 'earnings' ? 'Earnings' : story.kind === 'filing' ? 'Filing' : 'Company update');
    const freshnessState = sourceState(story);
    const freshness = text('span', `freshness ${freshnessState}`, freshnessState === 'current' ? 'Checked recently' : freshnessState === 'stale' ? 'Source check stale' : 'Check time missing');
    top.append(identity, type, freshness);
    const title = text('h3', '', story.headline);
    const summary = document.createElement('div'); summary.className = 'story-summary';
    const happenedLabel = text('p', 'story-label', 'What happened');
    const happened = text('p', 'story-body', story.happened);
    summary.append(happenedLabel, happened);
    const whyLabel = text('p', 'story-label', 'Why it matters');
    const why = text('p', 'story-body story-why', story.why);
    const meta = document.createElement('div'); meta.className = 'source-meta';
    const pub = document.createElement('span'); pub.append(document.createTextNode('Published '));
    const pubTime = document.createElement('time'); pubTime.dateTime = story.publishedAt; pubTime.textContent = timeLabel(story.publishedAt); pub.append(pubTime);
    const check = document.createElement('span'); check.append(document.createTextNode('Last checked '));
    const checkTime = document.createElement('time'); checkTime.dateTime = story.checkedAt; checkTime.textContent = timeLabel(story.checkedAt); check.append(checkTime);
    meta.append(pub, check);
    const verify = document.createElement('a'); verify.className = 'source-link'; verify.href = story.sourceUrl; verify.textContent = `Where to verify: ${story.label || 'original source'}`;
    if (/^https:\/\//i.test(story.sourceUrl)) { verify.target = '_blank'; verify.rel = 'noopener noreferrer'; }
    const details = sourceRecord(story);
    verify.addEventListener('click', () => { details.open = true; });
    const more = document.createElement('details'); more.className = 'story-more'; more.open = !state.listView;
    const moreSummary = document.createElement('summary'); moreSummary.textContent = 'More details';
    const expanded = document.createElement('div'); expanded.className = 'story-expanded';
    expanded.append(whyLabel, why, meta, verify, details);
    more.append(moreSummary, expanded);
    const status = text('p', 'card-status', '');
    const actions = actionControls(story, status);
    if (story.ticker === 'ALFA' && story.fictional) {
      const detailLink = document.createElement('a'); detailLink.className = 'sample-detail-link';
      detailLink.href = 'sample-stock.html'; detailLink.textContent = 'View 30-day sample stock detail';
      actions.append(detailLink);
    }
    article.append(top, title, summary, more, actions, status);
    return article;
  }

  function renderQuote() {
    const panel = document.querySelector('.quote-panel');
    const host = $('quote-widget');
    if (!panel || !host) return;
    panel.hidden = state.paid;
    $('paid-quote-note').hidden = !state.paid;
    if (state.paid) { host.replaceChildren(); return; }
    const symbol = $('quote-symbol').value;
    if (host.dataset.symbol === symbol && host.firstChild) return;
    host.dataset.symbol = symbol;
    const frame = document.createElement('iframe');
    // Same official quote embed URL/config produced by OpenTrader's loader.
    // Keep provider execution cross-origin instead of loading its code into
    // Daybook's account origin. Credit is always visible below the frame.
    frame.src = 'https://demo.opentrader.markets/?view=embed#' + encodeURIComponent(JSON.stringify({ widget: 'quote', symbol, theme: 'light' }));
    frame.title = `${symbol} · OpenTrader quote · delayed 15 minutes`;
    frame.referrerPolicy = 'no-referrer';
    host.replaceChildren(frame);
  }
  $('quote-symbol')?.addEventListener('change', renderQuote);

  function render() {
    renderQuote();
    const stories = getStories();
    const limit = state.paid ? MAX_PAID : MAX_FREE;
    const shown = stories.slice(0, limit);
    const grid = $('story-grid'); grid.replaceChildren(...shown.map(card));
    $('result-count').textContent = `${shown.length} of ${stories.length} ${stories.length === 1 ? 'story' : 'stories'} shown`;
    $('empty-state').hidden = shown.length !== 0;
    $('empty-state').textContent = USING_RESEARCH_FEED
      ? 'No verified material updates are included in this researcher snapshot. Coverage gaps may mean events were not checked; an empty feed is not evidence that nothing happened.'
      : 'No material updates in this fictional check. Daybook keeps the last checked time and does not fill the feed with low-value items.';
    $('story-grid').hidden = shown.length === 0;
    $('story-grid').classList.toggle('list-view', state.listView);
    $('priority-alert').hidden = !state.sampleFollowed;
    renderCoverage();
    $('feed-disclosure-title').textContent = USING_RESEARCH_FEED ? 'Researcher-reviewed source snapshot' : 'Fictional preview data';
    $('feed-disclosure-copy').textContent = USING_RESEARCH_FEED
      ? 'This view uses the separate researcher snapshot. It contains only reviewed source records and does not refresh sources live. An empty list can reflect incomplete coverage.'
      : 'Research stories in the walkthrough are fictional. The separate OpenTrader quote card displays real companies and delayed prices.';
    $('footer-disclosure').textContent = USING_RESEARCH_FEED
      ? 'Reviewed source snapshot · no trade calls · no predictive confidence · sample Priority alert is fictional'
      : 'Fictional demonstration only · no trade calls · no predictive confidence';
    $('fictional-mode').setAttribute('aria-pressed', String(!USING_RESEARCH_FEED));
    $('research-mode').setAttribute('aria-pressed', String(USING_RESEARCH_FEED));
    $('cards-view').setAttribute('aria-pressed', String(!state.listView));
    $('list-view').setAttribute('aria-pressed', String(state.listView));
    $('plan-note').textContent = state.paid
      ? `Paid demo · up to 15 sourced cards · ${state.saved.length}/${MAX_SAVED} stocks saved · checkout disabled`
      : 'Free preview · up to 6 sourced cards · 1 temporary favorite';
    $('hero-paid-toggle').textContent = state.paid ? 'Return to free preview' : 'Try paid demo';
    $('follow-sample').textContent = state.sampleFollowed ? 'Following ALFA · reset sample' : 'Follow a sample stock';
    $('follow-sample').setAttribute('aria-pressed', String(state.sampleFollowed));
    $('watchlist-filter').disabled = state.paid ? state.saved.length === 0 : !state.freeFavorite;
    $('try-paid-bottom').textContent = state.paid ? 'Return to free preview' : 'Open paid demo';
  }

  $('fictional-mode').addEventListener('click', () => setResearchMode(false));
  $('research-mode').disabled = !RESEARCH_FEED;
  $('research-mode').addEventListener('click', () => setResearchMode(true));
  $('cards-view').addEventListener('click', () => { state.listView = false; render(); });
  $('list-view').addEventListener('click', () => { state.listView = true; render(); });
  $('sort-by').addEventListener('change', render);
  function setPaid(value) {
    state.paid = Boolean(value);
    if (!state.paid) $('watchlist-filter').checked = false;
    state.quiet = false;
    render(); announce(state.paid ? 'Paid demo preview opened. No payment or checkout is enabled.' : 'Free preview selected.');
  }
  $('follow-sample').addEventListener('click', () => {
    if (state.sampleFollowed) {
      state.sampleFollowed = false;
      state.freeFavorite = null;
      $('watchlist-filter').checked = false;
      announce('Sample follow cleared. The free favorite resets on refresh.');
    } else {
      state.researchMode = false;
      CUSTOMER_FEED = SAMPLE_FEED;
      USING_RESEARCH_FEED = false;
      FEED = normalizeFeed(CUSTOMER_FEED);
      state.paid = false;
      state.sampleFollowed = true;
      state.freeFavorite = 'ALFA';
      $('watchlist-filter').checked = true;
      announce('Following fictional sample ALFA. The feed is filtered to ALFA and the Priority alert preview is open.');
    }
    render();
  });
  $('hero-paid-toggle').addEventListener('click', () => {
    if (!state.paid && $('watchlist-filter').checked) $('watchlist-filter').checked = false;
    setPaid(!state.paid);
  });
  $('try-paid-bottom').addEventListener('click', () => setPaid(!state.paid));
  $('watchlist-filter').addEventListener('change', render);
  loadSaved();
  render();

  // Small test-only control in the footer lets reviewers verify the empty state.
  const emptyToggle = makeButton('Show quiet-check example', 'small-button', () => {
    state.quiet = !state.quiet;
    emptyToggle.textContent = state.quiet ? 'Restore fictional updates' : 'Show quiet-check example';
    render(); announce(state.quiet ? 'No material updates in this fictional check.' : 'Fictional updates restored.');
  });
  emptyToggle.id = 'quiet-check';
  document.querySelector('footer').append(emptyToggle);
})();
