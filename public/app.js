const form = document.querySelector("#scan-form");
const input = document.querySelector("#wallet");
const output = document.querySelector("#output");
const hint = document.querySelector("#hint");

const usd = (value) => {
  if (value === null || value === undefined) return "—";
  if (Math.abs(value) >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (Math.abs(value) >= 1_000) return `$${(value / 1_000).toFixed(1)}k`;
  if (Math.abs(value) >= 1) return `$${value.toFixed(2)}`;
  return `$${value.toPrecision(3)}`;
};

const pct = (value) => {
  if (value === null || value === undefined) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}%`;
};

const amount = (value) => {
  if (value > 0 && value < 0.0001) return "<0.0001";
  return value.toLocaleString("en-US", { maximumFractionDigits: 4, minimumFractionDigits: 0 });
};

const direction = (value) => (value === null ? "" : value > 0 ? "up" : value < 0 ? "down" : "");

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function link(href, text) {
  const node = el("a", "src", text);
  node.href = href;
  node.rel = "noopener";
  node.title = href;
  return node;
}

function renderSummary(memo) {
  const box = el("section", "summary");
  const figures = [
    ["Priced value", usd(memo.totalValueUsd), `${memo.pricedHoldings} tokens priced`],
    ["Unpriced", String(memo.unpricedHoldings), "tokens with no CoinGecko price"],
    [
      "SOL",
      memo.solBalance.toLocaleString("en-US", { maximumFractionDigits: 3 }),
      memo.solValueUsd === null ? "price unavailable" : usd(memo.solValueUsd),
    ],
    ["Findings", String(memo.findings.length), `${memo.findings.filter((f) => f.severity === "high").length} high`],
  ];
  for (const [label, value, note] of figures) {
    const card = el("div", "stat");
    card.append(el("span", "stat-label", label), el("span", "stat-value", value), el("span", "stat-note", note));
    box.append(card);
  }
  return box;
}

function renderFindings(memo) {
  const section = el("section", "findings");
  section.append(el("h2", null, "Agent briefing"));
  if (memo.findings.length === 0) {
    section.append(el("p", "quiet", "No findings. Every priced holding passed the rules."));
    return section;
  }
  for (const finding of memo.findings) {
    const card = el("article", `finding ${finding.severity}`);
    const head = el("div", "finding-head");
    head.append(el("span", "badge", finding.severity), el("h3", null, finding.title));
    card.append(head, el("p", null, finding.detail));
    const sources = el("p", "sources");
    for (const source of finding.sources) {
      sources.append(link(source.url, "CoinGecko ↗"), document.createTextNode(" "));
    }
    card.append(sources);
    section.append(card);
  }
  return section;
}

function renderHoldings(memo) {
  const section = el("section", "holdings");
  section.append(el("h2", null, `Holdings (${memo.holdings.length})`));
  const table = el("table");
  const head = el("tr");
  for (const label of ["Token", "Amount", "Price", "Value", "24h", "7d", "Market cap", "Share", "Data"]) {
    head.append(el("th", null, label));
  }
  table.append(head);

  for (const view of memo.holdings) {
    const row = el("tr");
    if (view.valueUsd === null) row.className = "unpriced";
    const token = el("td");
    token.append(el("strong", null, view.symbol), el("span", "name", view.name));
    row.append(
      token,
      el("td", "num", amount(view.amount)),
      el("td", "num", view.priceUsd === null ? "—" : `$${view.priceUsd.toPrecision(4)}`),
      el("td", "num", usd(view.valueUsd)),
      el("td", `num ${direction(view.change24h)}`, pct(view.change24h)),
      el("td", `num ${direction(view.change7d)}`, pct(view.change7d)),
      el("td", "num", usd(view.marketCap)),
      el("td", "num", view.shareOfPortfolio === null ? "—" : pct(view.shareOfPortfolio * 100)),
    );
    const data = el("td");
    if (view.sources.length > 0) data.append(link(view.sources[0].url, "CoinGecko ↗"));
    else data.append(el("span", "quiet", "no CoinGecko match"));
    row.append(data);
    table.append(row);
  }
  section.append(table);

  if (memo.dataGaps.length > 0) {
    const gaps = el("div", "gaps");
    gaps.append(el("h3", null, "Data gaps"));
    for (const gap of memo.dataGaps) gaps.append(el("p", null, gap));
    section.append(gaps);
  }
  return section;
}

function render(memo) {
  output.replaceChildren(renderSummary(memo), renderFindings(memo), renderHoldings(memo));
}

function renderError(message) {
  output.replaceChildren(el("section", "error", message));
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const wallet = input.value.trim();
  if (!wallet) return;

  const button = form.querySelector("button");
  button.disabled = true;
  button.textContent = "Scouting…";
  hint.textContent = "Reading balances over Solana RPC, then pricing every mint CoinGecko indexes.";

  try {
    const response = await fetch(`/api/scan?wallet=${encodeURIComponent(wallet)}`);
    const body = await response.json();
    if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`);
    render(body);
    hint.textContent = `Memo generated ${new Date(body.generatedAt).toLocaleString()}.`;
    const url = new URL(window.location.href);
    url.searchParams.set("wallet", wallet);
    history.replaceState(null, "", url);
  } catch (error) {
    renderError(error instanceof Error ? error.message : String(error));
    hint.textContent = "Nothing was sent anywhere beyond this server.";
  } finally {
    button.disabled = false;
    button.textContent = "Scout";
  }
});

const initial = new URL(window.location.href).searchParams.get("wallet");
if (initial) {
  input.value = initial;
  form.requestSubmit();
}
