/**
 * Markdown for AI answers that are still streaming. Unfinished syntax at the end of the text
 * (an open code fence, half a bold run, an incomplete link or formula) is closed or hidden before
 * parsing, so the answer never flickers through raw markup. Finished blocks are rendered once and
 * reused, so each streamed piece only re-renders the block it belongs to.
 *
 * Output is sanitized to an allowlist: no raw HTML from the model, no images, no scripts, and only
 * http(s) and mailto links, which open in a new tab.
 */
import {Marked, type Token, type Tokens, type TokenizerAndRendererExtension} from "marked"
import temmlURL from "temml/dist/temml.mjs?url"

const escapeHTML = (text: string) => text.replace(/[&<>"']/g, character =>
  ({"&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"})[character]!)

type Temml = typeof import("temml").default

// Temml's published module is loaded as is: bundling it corrupts the Unicode surrogate ranges in
// its lexer and splits commands such as \sum into \s + um (see math-handwriting-worker.ts).
let temml: Temml | undefined
let temmlLoading: Promise<void> | undefined
/** Counts loads of the formula renderer, so blocks rendered before it arrived are rendered again. */
let mathGeneration = 0

/** Loads the formula renderer; formulas show as TeX until it is ready. */
export function loadMarkdownMath() {
  return temmlLoading ??= (import.meta.env.MODE === "test"
    ? import("temml")
    : import(/* @vite-ignore */ new URL(temmlURL, import.meta.url).href) as Promise<{default: Temml}>)
    .then(module => { temml = module.default; mathGeneration++ })
    .catch(() => { temmlLoading = undefined })
}

function renderMath(tex: string, displayMode: boolean) {
  if(!temml) {
    void loadMarkdownMath()
    return `<code class="math-pending">${escapeHTML(tex)}</code>`
  }
  try {
    return temml.renderToString(tex, {displayMode, throwOnError: false, trust: false, annotate: true})
  }
  catch {
    return `<code class="math-error">${escapeHTML(tex)}</code>`
  }
}

const mathExtensions: TokenizerAndRendererExtension[] = [
  {
    name: "blockMath",
    level: "block",
    start: source => source.match(/^ {0,3}(?:\$\$|\\\[)/m)?.index,
    tokenizer(source) {
      const match = /^ {0,3}(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])[ \t]*(?:\n|$)/.exec(source)
      if(match) return {type: "blockMath", raw: match[0], text: (match[1] ?? match[2]).trim()}
    },
    renderer: token => `<div class="math-display">${renderMath(token.text, true)}</div>\n`,
  },
  {
    name: "inlineMath",
    level: "inline",
    start: source => source.match(/\$|\\\(/)?.index,
    tokenizer(source) {
      // $$…$$ inside a paragraph is display math too; a single $ needs text right after it and
      // no digit after the closing one, so that prices ($5 and $10) stay text.
      const match = /^\$\$([^$]+?)\$\$/.exec(source) ?? /^\$(?!\s)((?:\\.|[^\\$\n])+?)(?<!\s)\$(?!\d)/.exec(source) ?? /^\\\(([\s\S]+?)\\\)/.exec(source)
      if(match) return {type: "inlineMath", raw: match[0], text: match[1].trim(), display: match[0].startsWith("$$")}
    },
    renderer: token => renderMath(token.text, Boolean(token.display)),
  },
]

const safeHref = (href: string) => /^(?:https?:|mailto:)/i.test(href.trim()) ? href.trim() : ""

const markdown = new Marked({gfm: true, breaks: false, async: false})
markdown.use({
  extensions: mathExtensions,
  renderer: {
    code({text, lang}: Tokens.Code) {
      const language = (lang ?? "").trim().split(/\s+/)[0]
      return `<div class="code-block">${language ? `<div class="code-language">${escapeHTML(language)}</div>` : ""}<pre><code${
        language ? ` class="language-${escapeHTML(language)}"` : ""}>${escapeHTML(text.replace(/\n$/, ""))}</code></pre></div>\n`
    },
    // Markup the model writes is shown as text, never interpreted.
    html({text}: Tokens.HTML | Tokens.Tag) {
      return escapeHTML(text)
    },
    link({href, title, tokens}: Tokens.Link) {
      const text = this.parser.parseInline(tokens)
      const url = safeHref(href)
      if(!url) return text
      return `<a href="${escapeHTML(url)}"${title ? ` title="${escapeHTML(title)}"` : ""} target="_blank" rel="noopener noreferrer">${text}</a>`
    },
    image({text}: Tokens.Image) {
      return escapeHTML(text)
    },
  },
})

/**
 * Closes or hides syntax a stream left unfinished at its end. Only the end of the text can be
 * unfinished: everything before it was complete when more text followed.
 */
export function repairStreamingMarkdown(source: string) {
  let text = source
  // An open code fence runs to the end.
  const fences = text.match(/^ {0,3}(`{3,}|~{3,})/gm) ?? []
  let openFence: string | null = null
  for(const fence of fences) {
    const marker = fence.trim()
    if(!openFence) openFence = marker
    else if(marker[0] === openFence[0] && marker.length >= openFence.length) openFence = null
  }
  if(openFence) return `${text}${text.endsWith("\n") ? "" : "\n"}${openFence}`
  // Display math that is still open is held back until it closes.
  const displayDollars = (text.match(/\$\$/g) ?? []).length
  if(displayDollars % 2) text = text.slice(0, text.lastIndexOf("$$"))
  const blockBreak = text.lastIndexOf("\n\n")
  const lastBlockStart = blockBreak < 0 ? 0 : blockBreak + 2
  let block = text.slice(lastBlockStart)
  const head = text.slice(0, lastBlockStart)
  // A half-typed table row or a lone list marker or heading hash shows nothing yet.
  block = block.replace(/(^|\n)\s*(?:[-*+]|\d+[.)]|#{1,6})\s*$/, "$1")
  // An unfinished link shows its text; an unfinished image nothing.
  block = block.replace(/!\[[^\]]*(?:\]\([^)]*)?$/, "")
  block = block.replace(/\[([^\]]*)\]\([^)]*$/, "$1")
  block = block.replace(/\[([^\]]*)$/, "$1")
  // Inline code that is still open closes at the end.
  const lines = block.split("\n")
  let last = lines.pop() ?? ""
  const ticks = (last.match(/`/g) ?? []).length
  if(ticks % 2) last += "`"
  else {
    // Inline math that is still open is held back: half a formula renders badly.
    const outsideCode = last.replace(/`[^`]*`/g, "")
    const dollars = (outsideCode.match(/(?<!\\)\$/g) ?? []).length
    if(dollars % 2) {
      const index = last.lastIndexOf("$")
      if(/\S/.test(last.slice(index + 1)) && !/^\d/.test(last.slice(index + 1))) last = last.slice(0, index)
    }
    // Emphasis that is still open closes at the end of the line.
    const plain = outsideCode.replace(/\$[^$]*\$/g, "")
    for(const marker of ["**", "__", "~~"]) {
      const count = plain.split(marker).length - 1
      if(count % 2 && !last.trimEnd().endsWith(marker)) last = last.trimEnd() + marker
      else if(count % 2) last = last.trimEnd().slice(0, -marker.length).trimEnd()
    }
    const singles = (plain.replaceAll("**", "").match(/(?<![\w*])\*(?=\S)|(?<=\S)\*(?![\w*])/g) ?? []).length
    if(singles % 2 && !/\*\s*$/.test(last)) last = last.trimEnd() + "*"
  }
  lines.push(last)
  return head + lines.join("\n")
}

const allowedTags = new Set([
  "p", "br", "strong", "em", "del", "s", "code", "pre", "span", "div", "sup", "sub", "kbd",
  "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "hr", "a",
  "table", "thead", "tbody", "tr", "th", "td", "input",
  // MathML from temml.
  "math", "semantics", "annotation", "mrow", "mi", "mn", "mo", "ms", "mtext", "mspace", "msup", "msub", "msubsup",
  "mfrac", "msqrt", "mroot", "mover", "munder", "munderover", "mtable", "mtr", "mtd", "mlabeledtr", "mpadded",
  "mphantom", "menclose", "mstyle", "mmultiscripts", "mprescripts", "none", "merror",
])
const allowedAttributes: Record<string, Set<string>> = {
  "*": new Set(["class"]),
  a: new Set(["href", "title", "target", "rel"]),
  ol: new Set(["start"]),
  th: new Set(["align"]),
  td: new Set(["align"]),
  input: new Set(["type", "checked", "disabled"]),
  annotation: new Set(["encoding"]),
}
const mathAttributes = new Set(["display", "mathvariant", "stretchy", "fence", "separator", "lspace", "rspace", "accent",
  "accentunder", "columnalign", "rowspacing", "columnspacing", "rowalign", "width", "height", "depth", "voffset",
  "scriptlevel", "displaystyle", "notation", "linethickness", "minsize", "maxsize", "movablelimits", "symmetric",
  "form", "largeop", "xmlns", "style"])

function sanitize(root: ParentNode) {
  for(const node of Array.from(root.childNodes)) {
    if(node.nodeType === Node.COMMENT_NODE) { node.remove(); continue }
    if(node.nodeType !== Node.ELEMENT_NODE) continue
    const element = node as Element
    const tag = element.localName
    if(!allowedTags.has(tag)) {
      if(["script", "style", "iframe", "object", "embed", "template", "img", "svg"].includes(tag)) element.remove()
      else {
        sanitize(element)
        element.replaceWith(...Array.from(element.childNodes))
      }
      continue
    }
    const math = element.namespaceURI === "http://www.w3.org/1998/Math/MathML"
    for(const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase()
      const allowed = allowedAttributes["*"].has(name) || allowedAttributes[tag]?.has(name) || math && mathAttributes.has(name)
      // Math styles only size and space formulas; anything that loads or positions is dropped.
      if(!allowed || name.startsWith("on") || name === "style" && /url\(|position|expression/i.test(attribute.value)) element.removeAttribute(attribute.name)
    }
    if(tag === "a") {
      const href = safeHref(element.getAttribute("href") ?? "")
      if(href) element.setAttribute("href", href)
      else element.removeAttribute("href")
    }
    if(tag === "input" && element.getAttribute("type") !== "checkbox") { element.remove(); continue }
    sanitize(element)
  }
}

export function sanitizeHTML(html: string) {
  const template = document.createElement("template")
  template.innerHTML = html
  sanitize(template.content)
  return template.innerHTML
}

/**
 * Renders one message's Markdown as it streams. Each finished top-level block's HTML is kept,
 * keyed by its source, so later chunks re-render only the last block.
 */
export class StreamingMarkdown {
  private readonly blocks = new Map<string, string>()
  private generation = mathGeneration

  render(source: string, streaming = false) {
    if(this.generation !== mathGeneration) {
      this.blocks.clear()
      this.generation = mathGeneration
    }
    const text = streaming ? repairStreamingMarkdown(source) : source
    const tokens = markdown.lexer(text)
    const links = tokens.links
    const used = new Map<string, string>()
    const parts = tokens.map((token: Token, index) => {
      const last = index === tokens.length - 1
      const cached = !last || !streaming ? this.blocks.get(token.raw) : undefined
      if(cached !== undefined) {
        used.set(token.raw, cached)
        return cached
      }
      const list = Object.assign([token], {links}) as unknown as Token[]
      const html = sanitizeHTML(markdown.parser(list))
      if(!last || !streaming) used.set(token.raw, html)
      return html
    })
    this.blocks.clear()
    for(const [raw, html] of used) this.blocks.set(raw, html)
    return parts.join("")
  }
}

export function renderMarkdown(source: string) {
  return sanitizeHTML(markdown.parse(source) as string)
}
