// @vitest-environment happy-dom
import {beforeAll, describe, expect, it} from "vitest"
import {StreamingMarkdown, loadMarkdownMath, renderMarkdown, repairStreamingMarkdown} from "./ai-markdown"

beforeAll(() => loadMarkdownMath())

describe("repairStreamingMarkdown", () => {
  it("closes an open code fence", () => {
    expect(repairStreamingMarkdown("Text\n\n```js\nconst a = 1")).toBe("Text\n\n```js\nconst a = 1\n```")
  })

  it("leaves closed fences alone", () => {
    expect(repairStreamingMarkdown("```\na\n```\n\nDone")).toBe("```\na\n```\n\nDone")
  })

  it("closes emphasis and inline code at the end", () => {
    expect(repairStreamingMarkdown("This is **bold")).toBe("This is **bold**")
    expect(repairStreamingMarkdown("Use `npm i")).toBe("Use `npm i`")
    expect(repairStreamingMarkdown("Some *emph")).toBe("Some *emph*")
    expect(repairStreamingMarkdown("Some ~~gone")).toBe("Some ~~gone~~")
  })

  it("drops a marker that has no text yet", () => {
    expect(repairStreamingMarkdown("Text **")).toBe("Text")
  })

  it("shows the text of unfinished links and hides unfinished images", () => {
    expect(repairStreamingMarkdown("See [the docs](https://exa")).toBe("See the docs")
    expect(repairStreamingMarkdown("See [the do")).toBe("See the do")
    expect(repairStreamingMarkdown("![alt](http")).toBe("")
  })

  it("holds back unfinished math but keeps prices", () => {
    expect(repairStreamingMarkdown("So $x^2 + ")).toBe("So ")
    expect(repairStreamingMarkdown("It costs $5")).toBe("It costs $5")
    expect(repairStreamingMarkdown("Before\n\n$$\n\\int_0")).toBe("Before\n\n")
  })

  it("hides a bare list marker or heading hash", () => {
    expect(repairStreamingMarkdown("- one\n- ")).toBe("- one\n")
    expect(repairStreamingMarkdown("Intro\n\n##")).toBe("Intro\n\n")
  })
})

describe("renderMarkdown", () => {
  it("renders math with MathML", () => {
    const html = renderMarkdown("Euler: $e^{i\\pi} + 1 = 0$\n\n$$\\int_0^1 x\\,dx$$")
    expect(html).toContain("<math")
    expect(html).toContain("math-display")
  })

  it("labels the language of a code block and escapes its code", () => {
    const html = renderMarkdown("```js\nconst a = \"<b>\"\n```")
    expect(html).toContain("code-language")
    expect(html).toContain("const a = \"&lt;b&gt;\"")
  })

  it("shows raw HTML as text and drops scripts, images and unsafe links", () => {
    const html = renderMarkdown("<script>alert(1)</script>\n\nText <b>x</b> ![a](http://x/y.png) [bad](javascript:alert(1)) [ok](https://example.com)")
    expect(html).not.toContain("<script")
    expect(html).not.toContain("<img")
    expect(html).not.toContain("href=\"javascript:")
    expect(html).toContain("&lt;b&gt;")
    expect(html).toContain('href="https://example.com"')
    expect(html).toContain('target="_blank"')
  })
})

describe("StreamingMarkdown", () => {
  it("renders the same result as a full parse once the stream ends", () => {
    const source = "# Title\n\nSome **bold** text.\n\n- a\n- b\n\n```ts\nlet x: number = 1\n```\n"
    const renderer = new StreamingMarkdown()
    for(let index = 1; index < source.length; index += 7) renderer.render(source.slice(0, index), true)
    expect(renderer.render(source)).toBe(renderMarkdown(source))
  })
})
