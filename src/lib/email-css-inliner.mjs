import { parentPort, workerData } from "node:worker_threads";
import { load } from "cheerio/slim";
import juice from "juice/client";

function inlineEmailCss(html) {
  // Use the same HTML parser and entity options as Juice. Apply CSS to this
  // exact tree so reparsing cannot reintroduce an inliner control.
  const $ = load(html, { xml: { xmlMode: false, decodeEntities: false } });
  const elements = $("*");
  if (elements.length > 3_000) return;

  elements.each((_, element) => {
    for (const name of Object.keys(element.attribs)) {
      if (name.startsWith("data-juice-")) $(element).removeAttr(name);
    }
  });

  const styles = $("style");
  // Preserve the existing behavior of not applying styles marked data-embed.
  const css = styles.not("[data-embed]").map((_, element) => $(element).text()).get().join("\n");
  styles.remove();
  if (!css.trim()) return;

  // Limit stylesheet size and how often that text could be copied onto the
  // document. The worker deadline also covers selector matching and parsing.
  if (css.length > 32 * 1024 || css.length * elements.length > 8 * 1024 * 1024) return;
  juice.inlineDocument($, css, { inlineDuplicateProperties: false, insertPreservedExtraCss: false });

  const inlined = $.html();
  if (Buffer.byteLength(inlined) <= Buffer.byteLength(html) + 512 * 1024) return inlined;
}

parentPort.postMessage(inlineEmailCss(workerData));
