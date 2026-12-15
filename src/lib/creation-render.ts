import type { Creation } from "./creations";
function escape(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
function places(item: Creation) {
  const pins = item.document.pages.flatMap(page => item.sources[page.source - 1].pins)
    .filter(p => Number.isFinite(p.lat) && Math.abs(p.lat) <= 90 && Number.isFinite(p.lon) && Math.abs(p.lon) <= 180);
  if (!pins.length) return "";
  const x = pins.map(p => p.lon), y = pins.map(p => p.lat);
  const midX = (Math.min(...x) + Math.max(...x)) / 2, midY = (Math.min(...y) + Math.max(...y)) / 2;
  const scale = Math.min(510 / Math.max(.001, Math.max(...x) - Math.min(...x)), 290 / Math.max(.001, Math.max(...y) - Math.min(...y)));
  const dots = pins.map((p, i) => {
    const cx = 300 + (p.lon - midX) * scale, cy = 180 - (p.lat - midY) * scale;
    return `<g transform="translate(${cx} ${cy})"><circle r="17" fill="#934424" stroke="white"/>
      <text y="5" text-anchor="middle" fill="white">${i + 1}</text><title>${escape(p.label)}</title></g>`;
  });
  return `<figure><svg viewBox="0 0 600 360" xmlns="http://www.w3.org/2000/svg">
    <defs><pattern id="grid" width="30" height="30" patternUnits="userSpaceOnUse"><path d="M0 30V0H30" fill="none" stroke="#bdd2cc"/></pattern></defs>
    <rect width="600" height="360" fill="url(#grid)"/><text x="10" y="24">↑ N</text>${dots.join("")}</svg>
    <ol>${pins.map(p => `<li>${escape(p.label)} · ${p.lat.toFixed(4)}°, ${p.lon.toFixed(4)}°</li>`).join("")}</ol></figure>`;
}
// The same inert, self-contained document powers the sandboxed preview and the downloadable copy.
export function renderCreation(item: Creation) {
  const { title, intro, layout } = item.document;
  const pages = [...item.document.pages];
  if (layout === "timeline") pages.sort((a, b) => (a.date || "~").localeCompare(b.date || "~"));
  const sections = pages.map((page, index) => {
    const source = item.sources[page.source - 1];
    const image = source.image && /^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/.test(source.image)
      ? `<img alt="" src="${source.image}">` : "";
    return `<article><small>${String(index+1).padStart(2,"0")}　/　${escape(page.date)}</small>
      <h2>${escape(page.heading)}</h2>${image}<p>${escape(page.text)}</p>
      <footer>[${page.source}] ${escape(source.title)}</footer></article>`;
  });
  return `<!doctype html><html><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="albarque-creation" content="${escape(item.id)}"><title>${escape(title)}</title>
    <style>
    *{box-sizing:border-box}body{margin:0;background:#f7f2e9;color:#253e37;font:16px/1.65 Georgia,serif;overflow-wrap:anywhere}
    main{max-width:960px;margin:auto}header,article,figure{padding:clamp(18px,6vw,68px);margin:0}
    header{color:#fffcf1;background:#17453b;border-bottom:5px solid #ce995e}header small{color:#f0c892}
    h1,h2{line-height:1.12;font-weight:500;margin:.45em 0}h1{font-size:clamp(28px,7vw,72px)}h2{font-size:clamp(22px,5vw,40px)}
    p{white-space:pre-wrap}small,footer,ol{font:13px/1.6 system-ui,sans-serif}small,footer{color:#8c4626}
    article{border-bottom:1px solid #d3c7b5}img,svg{width:100%;display:block}img{max-height:65vh;object-fit:contain;margin:1.5em 0}
    svg{background:#ebf4ee}figure{padding-bottom:0}ol{columns:2 200px;padding-left:22px}
    .cards section,.map section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,275px),1fr));gap:12px;padding:14px}
    .cards article,.map article{padding:22px;background:#fffdf9}.timeline section{margin:0 5%;border-left:1px solid #b88957}
    .timeline article{position:relative;padding:24px}.timeline article:before{content:"";position:absolute;top:33px;left:-5px;background:#934424;width:9px;height:9px;border-radius:50%}
    @media print{header,body{color:black;background:white}small,header small{color:#444}article{break-inside:avoid}.book article{break-before:page}img{max-height:45vh}}
    </style></head><body><main class="${escape(layout)}"><header><small>ALBARQUE　◆　${item.revision ? "v" + Number(item.revision) : "◇"}</small>
    <h1>${escape(title)}</h1><p>${escape(intro)}</p></header>${layout === "map" ? places(item) : ""}
    <section>${sections.join("")}</section></main></body></html>`;
}
