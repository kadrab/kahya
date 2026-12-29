// A Markdown file as a page. The text comes from an agent, so it is built from nodes, HTML in it is
// shown as text, and nothing it names is loaded.
import { marked } from "/marked/lib/marked.esm.js";
import { h } from "./lib.js";
import { placed, splitFront } from "./markdown-lines.js";

const WEB = /^https?:\/\//i;
const OTHER = /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i; // another scheme, another host or a place in this file

/**
 * `added` and `removed` say what a change did, by line; without them nothing is marked.
 * `open` gets the path of another file a link leads to, written as in the document.
 *
 * @param {string} source
 * @param {{ added?: Set<number>, removed?: Map<number, number>, open?: (href: string) => void }} [options]
 */
export function markdownPage(source, { added = new Set(), removed = new Map(), open } = {}) {
  const { front, text, first } = splitFront(source);
  const touched = (from, to) => {
    for (let line = from; line <= to; line++) if (added.has(line)) return ".changed";
    return "";
  };
  const draw = { touched, open };
  const gone = [...removed].sort(([a], [b]) => a - b);
  const goneUntil = (line) => {
    const notes = [];
    while (gone.length && gone[0][0] <= line) notes.push(removedNote(gone.shift()[1]));
    return notes;
  };
  return h(
    ".doc",
    {},
    front && [goneUntil(first - 1), h(`pre${touched(1, first - 1)}`, {}, front)],
    placed(marked.lexer(text), first).map((place) => [goneUntil(place.to), block(place, draw)]),
    goneUntil(Infinity),
  );
}

const removedNote = (count) => h("p.removed", {}, `${count} ${count === 1 ? "line" : "lines"} removed here`);

const BLOCKS = {
  space: () => null,
  hr: (token, mark) => h(`hr${mark}`),
  heading: (token, mark, draw) => h(`h${token.depth}${mark}`, {}, inline(token.tokens, draw)),
  paragraph: (token, mark, draw) => h(`p${mark}`, {}, inline(token.tokens, draw)),
  text: (token, mark, draw) => h(`span${mark}`, {}, inline(token.tokens ?? [token], draw)),
  checkbox: (token) => checkbox(token),
  code: (token, mark) => h(`pre${mark}`, {}, token.text),
};

function block({ token, from, to }, draw) {
  if (token.type === "list") return list(token, from, draw);
  if (token.type === "table") return table(token, from, draw);
  if (token.type === "blockquote") return h("blockquote", {}, blocks(token.tokens, from, draw));
  const mark = draw.touched(from, to);
  // What a page would hide, such as an HTML comment, is part of what the user approves.
  return BLOCKS[token.type]?.(token, mark, draw) ?? (token.type === "space" ? null : raw(token, mark));
}

const blocks = (tokens, first, draw) => placed(tokens, first).map((place) => block(place, draw));
const raw = (token, mark = "") => h(`p.raw${mark}`, {}, token.raw.trim());
const checkbox = ({ checked }) => h("input", { type: "checkbox", checked, disabled: true });

function list(token, first, draw) {
  const items = placed(token.items, first).map(({ token: item, from }) =>
    h(`li${item.task ? ".todo" : ""}`, {}, blocks(item.tokens, from, draw)),
  );
  return token.ordered ? h("ol", { start: token.start }, items) : h("ul", {}, items);
}

/** The head and the line under it, then one line for each row. */
function table(token, first, draw) {
  const row = (cells, tag, line) =>
    h(
      `tr${draw.touched(line, line)}`,
      {},
      cells.map((cell) => h(tag, { style: cell.align && `text-align:${cell.align}` }, inline(cell.tokens, draw))),
    );
  return h(
    ".doc-table",
    {},
    h(
      "table",
      {},
      h("thead", {}, row(token.header, "th", first)),
      h(
        "tbody",
        {},
        token.rows.map((cells, i) => row(cells, "td", first + 2 + i)),
      ),
    ),
  );
}

const INLINE = {
  strong: (token, draw) => h("strong", {}, inline(token.tokens, draw)),
  em: (token, draw) => h("em", {}, inline(token.tokens, draw)),
  del: (token, draw) => h("del", {}, inline(token.tokens, draw)),
  codespan: (token) => h("code", {}, token.text),
  br: () => h("br"),
  escape: (token) => token.text,
  checkbox,
  link,
  image: (token) => h("span.picture", { title: token.href }, `Image: ${token.text || token.href}`),
  text: (token, draw) => (token.tokens ? inline(token.tokens, draw) : token.text),
  html: (token) => h("span.raw", {}, token.raw),
};

const inline = (tokens, draw) => tokens.map((token) => INLINE[token.type]?.(token, draw) ?? token.raw);

function link({ href, tokens }, draw) {
  const text = inline(tokens, draw);
  if (WEB.test(href)) return h("a", { href, title: href, target: "_blank", rel: "noopener noreferrer" }, text);
  if (draw.open && !OTHER.test(href)) return h("button.link", { title: href, onclick: () => draw.open(href) }, text);
  return h("span.place", { title: href }, text);
}
