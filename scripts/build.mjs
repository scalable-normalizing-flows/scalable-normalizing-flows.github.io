#!/usr/bin/env node
// Zero-dependency static site generator for "Scalable Normalizing Flows".
// Reads data/projects.json and writes index.html + projects/<id>/index.html.
// Usage: node scripts/build.mjs   (run from the web/ dir or anywhere)

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const SITE_URL = "https://scalable-normalizing-flows.github.io";
const data = JSON.parse(readFileSync(join(ROOT, "data", "projects.json"), "utf8"));
const { site, categories } = data;
// `hidden: true` projects are excluded from the block grid, timeline, and page generation.
const projects = data.projects.filter((p) => !p.hidden);

// ---------- helpers ----------
const esc = (s = "") =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const isVideo = (img) => img && img.toLowerCase().endsWith(".mp4");

function versionedAsset(path) {
  const hash = createHash("sha256").update(readFileSync(join(ROOT, path))).digest("hex");
  return `${path}?v=${hash.slice(0, 10)}`;
}

// Recency key: arXiv ids encode YYMM in the first 4 digits and a submission
// sequence after the dot (e.g. 2605.08078). We fold both into one comparable
// number (YYMM + .sequence) so same-month papers order by submission too.
// For papers without an arXiv ID, use their publication month when available.
function recency(p) {
  const m = p.links && p.links.arxiv && p.links.arxiv.match(/abs\/(\d{2})(\d{2})\.(\d+)/);
  if (m) return Number(m[1]) * 100 + Number(m[2]) + Number("0." + m[3]);
  return ((p.year || 2000) - 2000) * 100 + (p.month || 0);
}
const byNewest = (a, b) => recency(b) - recency(a);

// where a card/item points to: external page wins, else internal project page.
// Link to the explicit index.html so it also works when opened via file://
// (directory URLs aren't auto-resolved to index.html under file://).
const hrefOf = (p, prefix = "") =>
  p.external ? p.external : `${prefix}projects/${p.id}/index.html`;
const isExternal = (p) => !!p.external;

function media(p, imgBase, cls) {
  if (p.comingSoon || !p.image) {
    return `<div class="${cls} placeholder">${esc(p.name)}</div>`;
  }
  const src = `${imgBase}${p.image}`;
  const fit = p.fit === "contain" ? " fit-contain" : "";
  const preview = cls === "media" && p.previewVideo;
  if (preview || isVideo(p.image)) {
    const videoSrc = preview ? imgBase + preview : src;
    const poster = preview ? src : p.poster && imgBase + p.poster;
    const posterAttr = poster ? ` poster="${poster}"` : "";
    return `<div class="${cls}${fit}"><video src="${videoSrc}"${posterAttr} aria-label="${esc(p.name)} preview" muted loop playsinline preload="none"></video></div>`;
  }
  return `<div class="${cls}${fit}"><img src="${src}" alt="${esc(p.name)}" loading="lazy"></div>`;
}

// ---------- icons (inline SVG) ----------
const ICON = {
  arxiv: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="16" y2="17"/></svg>`,
  code: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>`,
  blog: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`,
  page: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>`,
  github: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 .5C5.7.5.5 5.7.5 12c0 5.1 3.3 9.4 7.9 10.9.6.1.8-.3.8-.6v-2c-3.2.7-3.9-1.5-3.9-1.5-.5-1.3-1.3-1.7-1.3-1.7-1.1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.7 1.3 3.4 1 .1-.8.4-1.3.7-1.6-2.6-.3-5.3-1.3-5.3-5.8 0-1.3.5-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.3 1.2a11.5 11.5 0 0 1 6 0C17 4.7 18 5 18 5c.6 1.6.2 2.8.1 3.1.8.8 1.2 1.8 1.2 3.1 0 4.5-2.7 5.5-5.3 5.8.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6 4.6-1.5 7.9-5.8 7.9-10.9C23.5 5.7 18.3.5 12 .5z"/></svg>`,
  twitter: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M18.9 1.2h3.7l-8 9.1L24 22.8h-7.4l-5.8-7.6-6.6 7.6H.5l8.6-9.8L0 1.2h7.6l5.2 6.9zM17.6 20.6h2L6.5 3.3H4.3z"/></svg>`,
  scholar: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 1L1 7l11 6 9-4.9V17h2V7zM4 13.2V17l8 4 8-4v-3.8l-8 4.4z"/></svg>`,
  home: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>`,
};

const LINK_LABEL = { arxiv: "arXiv", code: "Code", blog: "Blog", page: "Project Page" };
const LINK_ORDER = ["arxiv", "page", "blog", "code"];

// Compact flowing-curve SVG used as the artistic motif inside designed tiles.
function tileFlow() {
  const W = 480, H = 300, N = 7, seg = 4, step = W / seg;
  let paths = "";
  for (let i = 0; i < N; i++) {
    const y = 26 + (i * (H - 52)) / (N - 1);
    const amp = 16 + (i % 3) * 13;
    let d = `M 0 ${y.toFixed(1)}`;
    for (let s = 0; s < seg; s++) {
      const x0 = s * step, x1 = (s + 1) * step;
      const cx1 = x0 + step * 0.4, cx2 = x0 + step * 0.6;
      const dir = (s + i) % 2 === 0 ? -1 : 1;
      d += ` C ${cx1.toFixed(1)} ${(y + dir * amp).toFixed(1)}, ${cx2.toFixed(1)} ${(y - dir * amp).toFixed(1)}, ${x1.toFixed(1)} ${y.toFixed(1)}`;
    }
    paths += `<path d="${d}"/>`;
  }
  return `<svg class="tile-flow" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${paths}</svg>`;
}

function linkButtons(p, { big } = {}) {
  const cls = big ? "btn" : "rlink";
  return LINK_ORDER.filter((k) => p.links && p.links[k])
    .map((k) => {
      const icon = big && ICON[k] ? ICON[k] : "";
      return `<a class="${cls}" href="${p.links[k]}" target="_blank" rel="noopener">${icon}${LINK_LABEL[k]}</a>`;
    })
    .join("");
}

function authorsHTML(s = "") {
  return esc(s).replace(/Jiatao Gu/g, '<span class="me">Jiatao Gu</span>');
}

// ---------- shared chrome ----------
function head(title, cssPrefix, canonicalPath, extraCss = "") {
  const portal = cssPrefix === "";
  const fonts = portal
    ? '<link rel="preload" href="assets/fonts/instrument-sans.woff2" as="font" type="font/woff2" crossorigin>'
    : `<link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">`;
  const theme = portal
    ? 'if(t==="dark")document.documentElement.removeAttribute("data-theme");'
    : 'if(t==="light")document.documentElement.setAttribute("data-theme","light");';
  return `<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <link rel="canonical" href="${SITE_URL}${canonicalPath}">
  <meta property="og:url" content="${SITE_URL}${canonicalPath}">
  ${fonts}
  <link rel="stylesheet" href="${cssPrefix}assets/css/style.css">${extraCss}
  <script>(function(){try{var t=localStorage.getItem("theme");${theme}}catch(e){}})();</script>
</head>`;
}

// sun / moon icons for the theme toggle
const THEME_ICON = {
  sun: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.6 4.6l1.8 1.8M17.6 17.6l1.8 1.8M19.4 4.6l-1.8 1.8M6.4 17.6l-1.8 1.8"/></svg>`,
  moon: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>`,
};

function themeToggle() {
  return `<button class="theme-toggle" id="themeToggle" type="button" aria-label="Toggle light / dark theme">
      <span class="ic-sun">${THEME_ICON.sun}</span><span class="ic-moon">${THEME_ICON.moon}</span>
    </button>`;
}

function nav(prefix) {
  return `<nav class="nav"><div class="wrap">
    <a class="nav-brand" href="${prefix}index.html">Scalable Normalizing Flows<span class="dot">.</span></a>
    <div class="nav-right">
      <div class="nav-links">
        <a href="${prefix}index.html#projects">Projects</a>
        <a href="${prefix}index.html#idea">The Idea</a>
        <a href="${prefix}index.html#foundations">Foundations</a>
        <a href="${prefix}index.html#research">Timeline</a>
      </div>
      ${themeToggle()}
    </div>
  </div></nav>`;
}

function socials() {
  const a = site.author;
  const s = [];
  if (a.github) s.push(`<a href="${a.github}" target="_blank" rel="noopener" aria-label="GitHub">${ICON.github}</a>`);
  if (a.twitter) s.push(`<a href="${a.twitter}" target="_blank" rel="noopener" aria-label="X">${ICON.twitter}</a>`);
  if (a.scholar) s.push(`<a href="${a.scholar}" target="_blank" rel="noopener" aria-label="Scholar">${ICON.scholar}</a>`);
  if (a.homepage) s.push(`<a href="${a.homepage}" target="_blank" rel="noopener" aria-label="Homepage">${ICON.home}</a>`);
  return s.join("");
}

function portalNav() {
  const links = [["projects", "Projects"], ["idea", "Normalizing Flows"], ["starflow", "STARFlow"], ["foundations", "Foundations"], ["research", "Publications"]]
    .map(([id, label]) => `<a href="#${id}">${label}</a>`).join("\n");
  return `<a class="skip-link" href="#projects">Skip to projects</a>
  <header class="portal-nav">
    <div class="wrap portal-nav-inner">
      <a class="portal-brand" href="#top" aria-label="${esc(site.title)} home"><span class="flow-mark" aria-hidden="true"></span>${esc(site.title)}</a>
      <nav class="portal-nav-links" aria-label="Main navigation">${links}</nav>
      <div class="portal-nav-actions">
        ${themeToggle()}
        <details class="mobile-nav"><summary aria-label="Navigation menu"><span></span><span></span></summary>
          <nav aria-label="Mobile navigation">${links}</nav>
        </details>
      </div>
    </div>
  </header>`;
}

// ---------- portal page ----------
function buildIndex() {
  const imgBase = "assets/img/projects/";

  // Diagram/plot figures look cluttered cropped into dark tiles, so projects
  // flagged `styledTile` get an artistic procedural tile — a colored mesh
  // gradient + drifting "normalizing flow" curves + bold name — instead of the
  // raw figure. Sample-grid images stay full-bleed. (The full figure still
  // shows, uncropped, on the project's own page.)
  const MESH = [
    "--c1:rgba(224,49,79,.60);--c2:rgba(245,158,11,.55);--c3:rgba(124,58,10,.65)",
    "--c1:rgba(245,158,11,.58);--c2:rgba(251,191,36,.50);--c3:rgba(95,40,120,.65)",
    "--c1:rgba(90,205,215,.50);--c2:rgba(224,49,79,.55);--c3:rgba(28,75,120,.65)",
    "--c1:rgba(255,150,205,.50);--c2:rgba(245,158,11,.55);--c3:rgba(120,40,95,.65)",
    "--c1:rgba(125,150,255,.55);--c2:rgba(120,225,205,.45);--c3:rgba(48,55,135,.65)",
    "--c1:rgba(155,140,255,.55);--c2:rgba(255,175,150,.45);--c3:rgba(64,52,130,.65)",
  ];
  const tileMesh = (p) => {
    const i = projects.findIndex((x) => x.id === p.id);
    return MESH[((i % MESH.length) + MESH.length) % MESH.length];
  };
  const coverMedia = (p, cls) => {
    if (p.styledTile || p.comingSoon || !p.image) {
      const flow = cls === "media" ? tileFlow() : "";
      return `<div class="${cls} styled" style="${tileMesh(p)}">${flow}<span class="wm">${esc(p.name)}</span></div>`;
    }
    return media(p, imgBase, cls);
  };

  // Keep the same editorial order in the featured pair and the project gallery.
  const rank = (id) => {
    const i = (site.importanceOrder || []).indexOf(id);
    return i === -1 ? 999 : i;
  };
  // The block grid shows ONLY the user's own papers — community "related" work
  // and classical "foundation" work are excluded (they live in the timeline /
  // Foundations strip).
  const byImportance = [...projects]
    .filter((p) => !p.related && !p.foundation)
    .sort((a, b) => rank(a.id) - rank(b.id));

  const hasPreviewPair = byImportance[0]?.previewVideo && byImportance[1]?.previewVideo;
  const cards = byImportance.map((p, index) => {
    const galleryAnchor = index === (hasPreviewPair ? 2 : 0) ? ' id="project-gallery"' : "";
    const target = isExternal(p) ? ' target="_blank" rel="noopener"' : "";
    const previewClass = p.previewVideo ? " tile-preview" : "";
    const caption = `<div class="project-caption">
        <div class="project-credit">
          <h3>${esc(p.name)}<span aria-hidden="true">${isExternal(p) ? "↗" : "→"}</span></h3>
          <span class="project-venue">${esc(p.venue)}</span>
        </div>
        <p>${esc(p.title)}</p>
      </div>`;
    const artwork = p.cardExamples
      ? `<div class="card-examples">${p.cardExamples.map(example => `
        <figure class="card-example">
          <div class="example-image"><img src="${imgBase}${esc(example.image)}" alt="${esc(example.alt)}" loading="lazy"></div>
          <figcaption>
            <span class="example-direction">${esc(example.direction)}</span>
            <p><q>${esc(example.prompt)}</q></p>${example.answer ? `
            <p class="example-answer">${esc(example.answer)}</p>` : ""}
          </figcaption>
        </figure>`).join("")}</div>`
      : coverMedia(p, "media");
    return `<a class="tile project-card${previewClass}" data-project="${esc(p.id)}" data-size="${esc(p.size || "sm")}"${galleryAnchor} href="${hrefOf(p)}"${target}>
      ${artwork}
      ${caption}
    </a>`;
  });
  const previewPair = hasPreviewPair
    ? `<div class="preview-pair">${cards.slice(0, 2).join("\n")}</div>`
    : "";
  const gallery = hasPreviewPair ? cards.slice(2) : cards;

  const seriesTopics = new Set(byImportance.flatMap(p => p.categories));
  const filters = categories.map(category => {
    const all = category === "All";
    const otherGroupsOnly = !all && !seriesTopics.has(category);
    return `<button type="button" class="filter-btn${all ? " active" : ""}" aria-pressed="${all}" data-cat="${esc(category)}"${otherGroupsOnly ? " data-other-only hidden" : ""}>${esc(category)}</button>`;
  }).join("");

  const foundations = projects.filter((p) => p.foundation).sort((a, b) => recency(a) - recency(b));
  const foundationStrip = `<section class="research-section" id="foundations" aria-labelledby="foundations-title">
  <div class="wrap">
    <header class="research-heading">
      <h2 id="foundations-title">Foundations</h2>
      <p>The architectures behind today’s Transformer-based normalizing flows.</p>
    </header>
    <ol class="foundation-shelf">
      ${foundations.map((p) => `<li><a href="${p.external}" target="_blank" rel="noopener">
        <span class="foundation-date">${esc(p.venue)}</span>
        <h3>${esc(p.name)} <span aria-hidden="true">↗</span></h3>
        <p>${esc(p.title.startsWith(p.name + ": ") ? p.title.slice(p.name.length + 2) : p.title)}</p>
      </a></li>`).join("\n      ")}
    </ol>
  </div>
</section>`;

  const ordered = projects.filter((p) => !p.foundation).sort(byNewest);
  const items = ordered.map((p) => {
    const projectUrl = hrefOf(p);
    const target = /^https?:\/\//.test(projectUrl) ? ' target="_blank" rel="noopener"' : "";
    const resources = LINK_ORDER.filter((key) => p.links?.[key] && p.links[key] !== projectUrl)
      .map((key) => `<a href="${p.links[key]}" target="_blank" rel="noopener">${LINK_LABEL[key]} <span aria-hidden="true">↗</span></a>`)
      .join("");
    return `<li class="ritem publication-row" data-categories="${esc((p.categories || []).join(","))}"${p.related ? " data-other-group hidden" : ""}>
      <div class="publication-venue">${esc(p.comingSoon ? "Forthcoming" : p.venue)}${p.award ? `<span>${esc(p.award)}</span>` : ""}</div>
      <div class="publication-text">
        <h3><a href="${projectUrl}"${target}>${esc(p.name)} <span class="publication-arrow" aria-hidden="true">${target ? "↗" : "→"}</span></a></h3>
        <p>${esc(p.title)}</p>
      </div>${resources ? `\n      <div class="publication-links">${resources}</div>` : ""}
    </li>`;
  }).join("\n");

  // Pair a deterministic Gaussian point cloud with its image under an invertible shear.
  // Both views share a coordinate frame and each point keeps its identity in transit.
  const flowPoints = Array.from({ length: 144 }, (_, i) => {
    const radius = Math.sqrt(-2 * Math.log((i + 0.5) / 144));
    const angle = i * Math.PI * (3 - Math.sqrt(5));
    const z1 = radius * Math.cos(angle);
    const z2 = radius * Math.sin(angle);
    const x2 = 0.32 * z2 + 1.4 * Math.sin(1.55 * z1);
    return `<i style="--point-x:${(50 + z1 * 12.8).toFixed(2)}%;--data-y:${(50 - x2 * 15).toFixed(2)}%;--noise-y:${(50 - z2 * 15).toFixed(2)}%"></i>`;
  }).join("");

  const ideaHTML = `<section class="research-section method-section" id="idea" aria-labelledby="method-title">
  <div class="wrap">
    <div class="method-layout">
      <div class="method-text">
        <h2 id="method-title">How normalizing flows work</h2>
        <p>A normalizing flow learns a reversible map between data and a simple noise distribution.</p>
        <dl class="method-directions">
          <div><dt>Encode</dt><dd>Map a data point <math><mi>x</mi></math> to its latent coordinates <math><mi>z</mi></math>. The change of variables gives its exact density under the model.</dd></div>
          <div><dt>Generate</dt><dd>Sample <math><mi>z</mi></math> from the base distribution and run the same network in reverse to produce <math><mi>x</mi></math>.</dd></div>
        </dl>
        <figure class="density-law">
          <figcaption>Change of variables</figcaption>
          <math display="block" aria-label="The data density at x equals the base density at f of x times the absolute value of the Jacobian determinant at x.">
            <mrow>
              <msub><mi>p</mi><mi>X</mi></msub><mo stretchy="false">(</mo><mi>x</mi><mo stretchy="false">)</mo>
              <mo>=</mo>
              <msub><mi>p</mi><mi>Z</mi></msub><mo stretchy="false">(</mo><mi>f</mi><mo stretchy="false">(</mo><mi>x</mi><mo stretchy="false">)</mo><mo stretchy="false">)</mo>
              <mo lspace=".14em" rspace="0em">&InvisibleTimes;</mo>
              <mrow class="jacobian">
                <mo fence="true" stretchy="false">|</mo><mo form="prefix">det</mo>
                <msub><mi>J</mi><mi>f</mi></msub><mo stretchy="false">(</mo><mi>x</mi><mo stretchy="false">)</mo><mo fence="true" stretchy="false">|</mo>
              </mrow>
            </mrow>
          </math>
        </figure>
      </div>
      <fieldset class="flow-demo">
        <legend>Invertible transform in two dimensions</legend>
        <input type="radio" name="flow-space" id="flow-data" checked>
        <input type="radio" name="flow-space" id="flow-noise">
        <div class="flow-controls">
          <label for="flow-data">Data <math><mi>x</mi></math></label>
          <label for="flow-noise">Noise <math><mi>z</mi></math></label>
        </div>
        <div class="flow-plot" aria-hidden="true">${flowPoints}</div>
      </fieldset>
    </div>
  </div>
</section>`;

  const starflowDiagrams = [
    {
      name: "Training",
      file: "starflow-training",
      description: 'Add a little Gaussian noise to the data. Each block predicts its own shifts and scales from causal context. Follow the blue arrow around each block to see its four inputs transformed in parallel. Subtract the shift and divide by the scale at each position to get <var>v</var>, then <var>u</var>, then <var>z</var>. Training maximizes the Gaussian log density plus the log-determinants of the encoding Jacobians (teal).'
    },
    {
      name: "Sampling",
      file: "starflow-sampling-wide",
      description: 'Draw one Gaussian vector per position. With <var>c<sub>1</sub></var> and <var>c<sub>2</sub></var> fixed, each block predicts a shift and scale from earlier outputs, generating one position at a time. The teal terms track the score (the gradient of log density). STARFlow Policy uses it to denoise actions before execution. The original image model denoises with a fine-tuned decoder.'
    }
  ].map(({ name, file, description }) => {
    const id = `starflow-${name.toLowerCase()}`;
    const video = versionedAsset(`assets/img/portal/${file}.mp4`);
    const poster = versionedAsset(`assets/img/portal/${file}.webp`);
    return `<article class="starflow-diagram" aria-labelledby="${id}-title">
        <div class="diagram-heading">
          <h3 id="${id}-title">${name}</h3>
          <a href="${video}" target="_blank" rel="noopener" aria-label="Open ${name.toLowerCase()} video in a new tab">Open video <span aria-hidden="true">↗</span></a>
        </div>
        <video id="${id}" width="2128" height="1040" controls muted loop playsinline preload="none" poster="${poster}" aria-labelledby="${id}-title" aria-describedby="starflow-mask ${id}-caption">
          <source src="${video}" type="video/mp4">
        </video>
        <div class="diagram-tools" hidden>
          <button type="button" class="diagram-playback" aria-controls="${id}" aria-label="Play ${name.toLowerCase()} video">Play</button>
          <button type="button" class="diagram-replay" aria-controls="${id}" aria-label="Replay ${name.toLowerCase()} video">Replay</button>
        </div>
        <p id="${id}-caption">${description}</p>
      </article>`;
  }).join("\n      ");
  const starflowHTML = `<section class="research-section starflow-section" id="starflow" aria-labelledby="starflow-title">
  <div class="wrap">
    <div class="starflow-layout">
      <header class="method-text">
        <h2 id="starflow-title">What is STARFlow?</h2>
        <p>STARFlow treats continuous data as a sequence of vectors. One deep autoregressive Transformer block and a few shallow blocks map that sequence to Gaussian noise. Running them in reverse generates a new sample.</p>
      </header>
      <p class="diagram-key" id="starflow-mask">
        <strong>Causal mask</strong>
        <span>→ Left context</span>
        <span>← Right context</span>
      </p>
      <div class="starflow-diagrams">
        ${starflowDiagrams}
      </div>
      <a class="starflow-paper" href="https://arxiv.org/abs/2506.06276" target="_blank" rel="noopener">Read the STARFlow paper <span aria-hidden="true">↗</span></a>
    </div>
    <div class="scaling-method">
      <h3>In the original image model</h3>
      <div class="scaling-notes">
        <div><h4>Latent patches</h4><p>A pretrained encoder turns an image into a grid of continuous latents. Each patch becomes one position in the sequence.</p></div>
        <div><h4>Noise-augmented training</h4><p>Gaussian noise is added to image latents during flow training. The image decoder is fine-tuned to reconstruct clean images from noisy latents.</p></div>
        <div><h4>Classifier-free guidance</h4><p>For class- or text-conditioned generation, guidance in the deep block trades off adherence to the condition against sample diversity.</p></div>
      </div>
      <p class="method-lineage"><a href="projects/tarflow/index.html">TARFlow</a> models image patches. <a href="projects/starflow/index.html">STARFlow</a> scales to high-resolution image latents, <a href="starflow-v/index.html">STARFlow-V</a> extends the architecture to video, and <a href="projects/starflow2/index.html">STARFlow2</a> couples it to a language model for multimodal generation.</p>
    </div>
  </div>
</section>`;

  const [titleLead, ...titleSubject] = site.title.split(" ");
  const portalHead = `
  <meta name="description" content="${esc(site.subtitle)}">
  <meta property="og:title" content="${esc(site.title)}">
  <meta property="og:description" content="${esc(site.subtitle)}">
  <meta property="og:image" content="${SITE_URL}/assets/img/portal/manifold.webp">
  <meta name="theme-color" content="#0a0a10">
  <link rel="icon" href="assets/img/portal/mark.svg" type="image/svg+xml">
  <link rel="stylesheet" href="${versionedAsset("assets/css/portal.css")}">
  <link rel="stylesheet" href="${versionedAsset("assets/css/portal-projects.css")}">
  <link rel="stylesheet" href="${versionedAsset("assets/css/portal-research.css")}">`;
  const html = `<!doctype html>
<html lang="en" data-theme="light">
${head(`${site.title} — ${site.tagline}`, "", "/", portalHead)}
<body class="portal" id="top">
${portalNav()}
<main>
<header class="portal-cover" aria-labelledby="cover-title">
  <div class="wrap cover-layout">
    <div class="cover-copy">
      <p class="cover-kicker">${esc(site.tagline)}</p>
      <h1 id="cover-title" class="cover-title"><span>${esc(titleLead)}</span> <em>${esc(titleSubject.join(" "))}</em></h1>
      <p class="cover-description">${esc(site.subtitle)}</p>
      <div class="cover-actions">
        <a class="cover-primary" href="#projects">Explore projects <span aria-hidden="true">↓</span></a>
        <a class="cover-secondary" href="#idea">How normalizing flows work <span aria-hidden="true">↗</span></a>
      </div>
    </div>
    <figure class="cover-art" aria-label="Animated copper ribbon sculpture">
      <video id="cover-motion" width="960" height="792" muted loop playsinline preload="none" poster="assets/img/portal/manifold.webp" aria-hidden="true">
        <source src="assets/img/portal/manifold.mp4" type="video/mp4">
      </video>
      <button type="button" class="motion-control" aria-label="Play animations" title="Play animations" hidden></button>
    </figure>
  </div>
</header>

<section id="projects" class="portal-projects" aria-labelledby="projects-title">
  <div class="wrap">
    <h2 id="projects-title">Selected projects</h2>
    <div class="project-wall">
      ${previewPair}
      <div class="project-gallery">
        ${gallery.join("\n")}
      </div>
    </div>
  </div>
</section>

${ideaHTML}

${starflowHTML}

${foundationStrip}

<section id="research" class="research-section archive-section" aria-labelledby="publications-title">
  <div class="wrap">
    <header class="research-heading">
      <h2 id="publications-title">Publications</h2>
    </header>
    <div class="publication-controls">
      <div class="publication-filters" role="group" aria-label="Filter publications">${filters}</div>
      <label class="publication-switch"><input id="include-other-groups" type="checkbox" role="switch" aria-controls="publication-list" autocomplete="off"> Include work from other groups</label>
    </div>
    <ol class="publications" id="publication-list">
${items}
    </ol>
  </div>
</section>

</main>
<footer class="portal-footer">
  <div class="wrap footer-layout">
    <div class="footer-signature"><span class="flow-mark" aria-hidden="true"></span>Scalable Normalizing Flows</div>
    <div class="footer-links">${socials()}</div>
    <a class="back-top" href="#top">Back to top <span aria-hidden="true">↑</span></a>
  </div>
</footer>

<script src="${versionedAsset("assets/js/filter.js")}"></script>
<script src="${versionedAsset("assets/js/portal.js")}"></script>
<script src="assets/js/theme.js"></script>
</body>
</html>`;

  writeFileSync(join(ROOT, "index.html"), html);
  return 1;
}

// ---------- project detail pages ----------
function buildProject(p) {
  // STARFlow-V has an external page — don't generate one.
  if (isExternal(p)) return 0;

  const prefix = "../../";
  const imgBase = `${prefix}assets/img/projects/`;
  const extraCss = `\n  <link rel="stylesheet" href="${prefix}assets/css/project.css">`;

  let body;
  if (p.comingSoon) {
    body = `<header class="proj-hero">
  <div class="wrap">
    <a class="back-link" href="${prefix}index.html">← Back to all projects</a>
    <div class="coming-wrap">
      <div class="proj-venue"><span class="badge-soon">Coming Soon</span></div>
      <div class="big"><span class="gradient-text">${esc(p.name)}</span></div>
      <p>${esc(p.title)}. This project is part of the Scalable Normalizing Flows research line — details and paper will appear here soon.</p>
    </div>
  </div>
</header>`;
  } else {
    const figure = p.image
      ? `<div class="proj-media wrap">${
          isVideo(p.image)
            ? `<video src="${imgBase}${p.image}" autoplay muted loop playsinline></video>`
            : `<img src="${imgBase}${p.image}" alt="${esc(p.name)} method figure">`
        }</div>`
      : "";

    const tldr = p.tldr
      ? `<section class="sec" id="tldr">
    <h3>TL;DR</h3>
    <div class="tldr-box">${esc(p.tldr)}</div>
  </section>`
      : "";

    const overview = p.overview
      ? `<section class="sec" id="overview">
    <h3>Overview</h3>
    ${p.overview.split("\n\n").map((para) => `<p class="proj-prose">${esc(para)}</p>`).join("\n    ")}
  </section>`
      : "";

    const method = p.image
      ? `<section class="sec" id="method">
    <h3>Method</h3>
    ${figure}
    <p class="fig-caption">Overview figure from the paper — see the linked paper for full details.</p>
  </section>`
      : "";

    const contribs = (p.contributions && p.contributions.length)
      ? `<section class="sec" id="contributions">
    <h3>Key Contributions</h3>
    <div class="contrib-grid">
      ${p.contributions
        .map((c, i) => `<div class="contrib-card"><div class="contrib-num">${i + 1}</div><p>${esc(c)}</p></div>`)
        .join("\n      ")}
    </div>
  </section>`
      : "";

    const bib = p.bibtex
      ? `<section class="sec" id="bibtex">
    <h3>BibTeX</h3>
    <div class="bibtex-box">
      <button class="copy-btn">Copy</button>
      <pre>${esc(p.bibtex)}</pre>
    </div>
  </section>`
      : "";

    const gallery = (p.gallery && p.gallery.length)
      ? `<section class="sec" id="gallery">
    <h3>Highlights</h3>
    <div class="gallery-grid">
      ${p.gallery
        .map((g) => `<a class="gallery-item" href="${imgBase}${g}" data-lightbox><img src="${imgBase}${g}" alt="${esc(p.name)} highlight" loading="lazy"></a>`)
        .join("\n      ")}
    </div>
  </section>`
      : "";

    // Thread walkthrough: lay the page out like the X thread — each tweet's text
    // followed by its image(s). When present, this replaces overview/method/
    // contributions/gallery so the narrative drives the page.
    const useThread = p.thread && p.thread.length;
    const threadHTML = useThread
      ? `<section class="sec" id="walkthrough">
    <h3>How it works</h3>
    <div class="thread">
      ${p.thread
        .map((t) => {
          const imgs = (t.images || [])
            .map((src) => `<a class="tw-shot" href="${imgBase}${src}" data-lightbox><img src="${imgBase}${src}" alt="" loading="lazy"></a>`)
            .join("");
          const media = imgs
            ? `<div class="tw-media n${t.images.length}">${imgs}</div>`
            : "";
          return `<div class="tw">
        <p class="tw-text">${esc(t.text)}</p>
        ${media}
      </div>`;
        })
        .join("\n      ")}
    </div>
  </section>`
      : "";

    // in-page section nav (only links to sections that exist)
    const navItems = useThread
      ? [
          tldr && ["tldr", "TL;DR"],
          ["abstract", "Abstract"],
          ["walkthrough", "How it works"],
          bib && ["bibtex", "BibTeX"],
        ].filter(Boolean)
      : [
          tldr && ["tldr", "TL;DR"],
          overview && ["overview", "Overview"],
          ["abstract", "Abstract"],
          method && ["method", "Method"],
          contribs && ["contributions", "Contributions"],
          gallery && ["gallery", "Highlights"],
          bib && ["bibtex", "BibTeX"],
        ].filter(Boolean);
    const secNav = `<nav class="sec-nav">${navItems
      .map(([id, label]) => `<a href="#${id}">${label}</a>`)
      .join("")}</nav>`;

    const mainSections = useThread
      ? `<section class="sec" id="abstract">
    <h3>Abstract</h3>
    <p class="proj-abstract">${esc(p.abstract)}</p>
  </section>
  ${threadHTML}
  ${bib}`
      : `${overview}
  <section class="sec" id="abstract">
    <h3>Abstract</h3>
    <p class="proj-abstract">${esc(p.abstract)}</p>
  </section>
  ${method}
  ${contribs}
  ${gallery}
  ${bib}`;

    body = `<header class="proj-hero">
  <div class="wrap">
    <a class="back-link" href="${prefix}index.html">← Back to all projects</a>
    <h1 class="proj-name"><span class="gradient-text">${esc(p.name)}</span></h1>
    <p class="proj-fulltitle">${esc(p.title)}</p>
    <div class="proj-venue">
      <span class="venue-pill">${esc(p.venue)}</span>
      ${p.award ? `<span class="award-pill">${esc(p.award)}</span>` : ""}
    </div>
    <p class="proj-authors">${authorsHTML(p.authors)}</p>
    <div class="link-row">${linkButtons(p, { big: true })}</div>
  </div>
</header>

${secNav}

<div class="proj-body wrap">
  ${tldr}
  ${mainSections}
</div>`;
  }

  const html = `<!doctype html>
<html lang="en">
${head(`${p.name} — Scalable Normalizing Flows`, prefix, `/projects/${p.id}/`, extraCss)}
<body>
${nav(prefix)}
${body}
<div class="lightbox" id="lightbox"><button class="lb-close" aria-label="Close">×</button><img src="" alt=""></div>
<footer class="site-foot">
  <div class="wrap">© ${new Date().getFullYear()} ${esc(site.author.name)} · <a href="${prefix}index.html">Scalable Normalizing Flows</a></div>
</footer>
<script src="${prefix}assets/js/project.js"></script>
<script src="${prefix}assets/js/theme.js"></script>
</body>
</html>`;

  const dir = join(ROOT, "projects", p.id);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), html);
  return 1;
}

// ---------- run ----------
buildIndex();
let n = 0;
for (const p of projects) n += buildProject(p);
console.log(`✓ Built index.html + ${n} project pages (${projects.length} projects total).`);
console.log(`  Skipped (external page): ${projects.filter(isExternal).map((p) => p.name).join(", ") || "none"}`);
