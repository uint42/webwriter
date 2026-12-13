// @vitest-environment happy-dom
import {hasPresentationState, presentationStateElements} from "../presentation-state.js"
import {afterEach, describe, expect, it, vi} from "vitest"
import {DOMEditor} from "../domeditor"
import {sharedDOMBody} from "../domdoc"
import type {EditorStateSnapshot} from "../editor-state"
import {restoreOriginalResourceURLs} from "../serialization"
import {executeFailureEvent} from "../editor-bridge"
import {markNames} from "../marks"
import * as Y from "yjs"

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe("StateFeature", () => {
  it.each([
    {kind: "caret", anchorPath: [0, 0], anchorOffset: 2, focusPath: [0, 0], focusOffset: 2},
    {kind: "forward range", anchorPath: [0, 0], anchorOffset: 1, focusPath: [2, 0], focusOffset: 3},
    {kind: "backward range", anchorPath: [2, 0], anchorOffset: 3, focusPath: [0, 0], focusOffset: 1},
    {kind: "element", anchorPath: [], anchorOffset: 3, focusPath: [], focusOffset: 4},
    {kind: "gap", anchorPath: [], anchorOffset: 3, focusPath: [], focusOffset: 3},
  ])("round-trips a $kind through a cloned snapshot without normalizing authored DOM", async ({anchorPath, anchorOffset, focusPath, focusOffset}) => {
    document.body.innerHTML = '<p class="authored">Before</p><!--keep--><p>After</p><snapshot-widget value="7"><span>Private</span></snapshot-widget><svg viewBox="0 0 10 10"><path d="M0 0L10 10"></path></svg>'
    const point = (path: number[]) => path.reduce<Node>((node, index) => node.childNodes[index], document.body)
    const editor = new DOMEditor()
    let snapshot: EditorStateSnapshot
    let authored: string
    try {
      document.getSelection()!.setBaseAndExtent(point(anchorPath), anchorOffset, point(focusPath), focusOffset)
      authored = editor.toHTML(true)
      snapshot = structuredClone(await editor.getActionHandler("snapshotState")({type: "snapshotState"})) as EditorStateSnapshot
      expect(snapshot.update).toBeInstanceOf(Uint8Array)
    }
    finally { editor.destroy() }
    document.body.replaceChildren()
    const restored = new DOMEditor({initialState: snapshot})
    try {
      const selection = document.getSelection()!
      expect(restored.toHTML(true)).toBe(authored)
      expect(selection.anchorNode).toBe(point(anchorPath))
      expect(selection.anchorOffset).toBe(anchorOffset)
      expect(selection.focusNode).toBe(point(focusPath))
      expect(selection.focusOffset).toBe(focusOffset)
      expect(document.querySelector("svg")!.namespaceURI).toBe("http://www.w3.org/2000/svg")
      expect(document.body.childNodes[1].nodeType).toBe(Node.COMMENT_NODE)
      expect(restored.toHTML(true)).not.toContain("◆")
    }
    finally { restored.destroy() }
  })

  it.each([
    '<video src="SOURCE" poster="COVER" controls=""></video>',
    '<video-widget src="SOURCE"><video poster="COVER"><source src="SOURCE"></video></video-widget>',
    '<template><template><video src="SOURCE" poster="COVER"></video></template></template>',
  ])("keeps uploaded videos and covers in a portable reload snapshot: %s", async markup => {
    const editor = new DOMEditor()
    const source = editor.createMediaURL(new Blob(["local video"], {type: "video/mp4"}))
    const cover = editor.createMediaURL(new Blob(["cover"], {type: "image/png"}))
    document.body.innerHTML = `<p>Keep<!--comment--></p>${markup.replaceAll("SOURCE", source).replaceAll("COVER", cover)}`
    const paragraph = document.querySelector("p")!
    document.getSelection()!.setPosition(paragraph.firstChild!, 2)
    let snapshot: EditorStateSnapshot
    try {
      snapshot = await editor.getActionHandler("snapshotState")({type: "snapshotState"}) as EditorStateSnapshot
      expect(document.querySelector("p")).toBe(paragraph)
    }
    finally { editor.destroy() }
    document.body.replaceChildren()
    const restored = new DOMEditor({initialState: snapshot})
    try {
      const saved = new DOMParser().parseFromString(await restored.serializeHTML(), "text/html")
      expect(saved.body.innerHTML).toBe(`<p>Keep<!--comment--></p>${markup
        .replaceAll("SOURCE", `data:video/mp4;base64,${btoa("local video")}`)
        .replaceAll("COVER", `data:image/png;base64,${btoa("cover")}`)}`)
      expect(document.getSelection()!.anchorNode).toBe(document.querySelector("p")!.firstChild)
      expect(document.getSelection()!.anchorOffset).toBe(2)
      expect(restored.toHTML(true)).toContain("blob:")
      expect(restored.toHTML(true)).not.toContain(source)
      expect(restored.toHTML(true)).not.toContain(cover)
    }
    finally { restored.destroy() }
  })

  it("captures widget-owned blob sources and rejects unreadable sources before reloading", async () => {
    document.body.innerHTML = '<video-widget src="blob:https://editor.example/widget-video"></video-widget>'
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("widget video", {headers: {"content-type": "video/webm"}}))
    const editor = new DOMEditor()
    try {
      const snapshot = await editor.getActionHandler("snapshotState")({type: "snapshotState"}) as EditorStateSnapshot
      expect(fetch).toHaveBeenCalledWith("blob:https://editor.example/widget-video")
      expect(snapshot.assets).toHaveLength(1)
      expect(await snapshot.assets![0].blob.text()).toBe("widget video")
      expect(document.querySelector("video-widget")!.getAttribute("src")).toBe("blob:https://editor.example/widget-video")
      const recovery = await editor.serializeRecoveryHTML()
      expect(recovery?.assets[0].blob).toBe(snapshot.assets![0].blob)
      expect(fetch).toHaveBeenCalledOnce()
      document.querySelector("video-widget")!.setAttribute("src", "blob:https://editor.example/unreadable")
      fetch.mockRejectedValue(new Error("File not found"))
      await expect(editor.getActionHandler("snapshotState")({type: "snapshotState"})).rejects.toThrow("File not found")
      expect(document.querySelector("video-widget")!.getAttribute("src")).toBe("blob:https://editor.example/unreadable")
    }
    finally { editor.destroy() }
  })

  it("captures current media when a source changes or nodes are added during snapshot preparation", async () => {
    const editor = new DOMEditor()
    const blob = new Blob(["old"], {type: "video/mp4"})
    const source = "blob:https://editor.example/old"
    const replacement = editor.createMediaURL(new Blob(["new"], {type: "video/mp4"}))
    document.body.innerHTML = `<video src="${source}"></video>`
    let finish!: (response: Response) => void
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(resolve => { finish = resolve }))
    try {
      const pending = editor.getActionHandler("snapshotState")({type: "snapshotState"})
      await vi.waitFor(() => expect(finish).toBeDefined())
      document.querySelector("video")!.src = replacement
      const audio = document.createElement("audio")
      audio.src = editor.createMediaURL(new Blob(["audio"], {type: "audio/mpeg"}))
      document.body.append(audio)
      finish(new Response(blob))
      const snapshot = await pending as EditorStateSnapshot
      const copy = new Y.Doc()
      try {
        Y.applyUpdate(copy, Uint8Array.from(snapshot.update))
        expect(sharedDOMBody(copy).toString()).toContain(replacement)
        expect(snapshot.assets).toEqual(expect.arrayContaining([
          expect.objectContaining({url: replacement}),
          expect.objectContaining({url: audio.src}),
        ]))
        expect(editor.toHTML(true)).not.toContain("base64")
      }
      finally { copy.destroy() }
    }
    finally { editor.destroy() }
  })

  it("reconstructs document HTML and the exact relative selection in a new editor realm", async () => {
    document.body.innerHTML = "<p>Hello <strong>world</strong></p><webwriter-demo value=\"7\"></webwriter-demo>"
    const editor = new DOMEditor()
    const text = document.querySelector("strong")!.firstChild!
    document.getSelection()!.setBaseAndExtent(text, 1, text, 4)

    const snapshot = await editor.getActionHandler("snapshotState")({type: "snapshotState"}) as EditorStateSnapshot
    editor.destroy()
    document.body.replaceChildren()

    const restored = new DOMEditor({initialState: snapshot})
    const restoredText = document.querySelector("strong")!.firstChild!
    const selection = document.getSelection()!
    expect(restored.toHTML(true)).toBe("<p>Hello <strong>world</strong></p><webwriter-demo value=\"7\"></webwriter-demo>")
    expect(selection.anchorNode).toBe(restoredText)
    expect(selection.anchorOffset).toBe(1)
    expect(selection.focusNode).toBe(restoredText)
    expect(selection.focusOffset).toBe(4)
    restored.destroy()
  })

  it("strips editor artifacts from normal serialization", async () => {
    document.body.innerHTML = '<p class="authored ◆element-selected">Hello</p><span class="◆editor-only">helper</span>'
    const editor = new DOMEditor()

    const html = await editor.getActionHandler("serializeDocument")({type: "serializeDocument"})

    expect(html).toContain('<p class="authored">Hello</p>')
    const serialized = new DOMParser().parseFromString(html as string, "text/html")
    expect(serialized.body.innerHTML).not.toContain("◆")
    expect(serialized.querySelector("[contenteditable]")).toBeNull()
    editor.destroy()
  })

  it("embeds media and scripts for offline saves and preserves restorable source URLs", async () => {
    // Keep the resource fixture inert in Happy DOM while exercising the same
    // script[src] serialization path used for executable scripts.
    document.body.innerHTML = '<img src="/photo.png"><script type="application/json" src="/app.js"></script>'
    vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
      const url = String(input)
      if(url.endsWith("app.js")) {
        return new Response("window.offline = true", {headers: {"content-type": "text/javascript"}})
      }
      return new Response(new Uint8Array([1, 2, 3]), {headers: {"content-type": "image/png"}})
    })
    const editor = new DOMEditor()

    const html = await editor.getActionHandler("serializeDocument")({
      type: "serializeDocument",
      offline: true,
    }) as string

    expect(html).toContain('data-webwriter-original-src="/photo.png"')
    expect(html).toContain('src="data:image/png;base64,AQID"')
    expect(html).toContain('data-webwriter-original-src="/app.js"')
    const embeddedScript = new DOMParser().parseFromString(html, "text/html").querySelector<HTMLScriptElement>('script[data-webwriter-original-src="/app.js"]')!
    expect(atob(embeddedScript.src.split(",")[1])).toBe("window.offline = true")
    expect(html).not.toContain('<script src="/app.js"')

    const parsed = new DOMParser().parseFromString(html, "text/html")
    restoreOriginalResourceURLs(parsed)
    expect(parsed.querySelector("img")?.getAttribute("src")).toBe("/photo.png")
    expect(parsed.querySelector('script[src="/app.js"]')?.getAttribute("src")).toBe("/app.js")
    expect(parsed.querySelector('script[src="/app.js"]')?.textContent).toBe("")
    expect(parsed.querySelector("[data-webwriter-original-src]")).toBeNull()
    editor.destroy()
  })

  it("leaves the native caret unchanged when opening and closing clean HTML", () => {
    document.body.innerHTML = "<p>Hello <b>world</b></p>"
    const editor = new DOMEditor()
    const text = document.querySelector("b")!.firstChild!
    const selection = document.getSelection()!
    selection.setPosition(text, 2)
    editor.getActionHandler("beginHTMLSelectionEdit")({type: "beginHTMLSelectionEdit"})
    expect(selection.isCollapsed).toBe(true)
    expect(selection.anchorNode).toBe(text)
    expect(selection.anchorOffset).toBe(2)
    expect((presentationStateElements(document, "style-target-hovered")[0] ?? null)).toBeNull()
    expect(selection.isCollapsed).toBe(true)
    editor.getActionHandler("discardHTMLSelectionEdit")({type: "discardHTMLSelectionEdit"})
    expect(selection.anchorNode).toBe(text)
    expect(selection.anchorOffset).toBe(2)
    expect(selection.isCollapsed).toBe(true)
    expect((presentationStateElements(document, "style-target-hovered")[0] ?? null)).toBeNull()
    editor.destroy()
  })

  it.each(["<p><b>Text</b></p>", "<unknown-widget><!--keep--><span>Text</span></unknown-widget>", '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" /></svg>'])("reads HTML without adding hover markers or changing the selection: %s", html => {
    document.body.innerHTML = html + "<p>Other</p>"
    const editor = new DOMEditor()
    const expected = document.body.firstElementChild!.outerHTML
    const selection = document.getSelection()!
    selection.setPosition(document.body, 0)
    const target = document.body.firstElementChild!
    const before = editor.toHTML(true)
    for(let i = 0; i < 3; i++) {
      expect(editor.features.state.actions.beginHTMLSelectionEdit({type: "beginHTMLSelectionEdit", path: [0]})).toEqual({html: expected})
    }
    expect((presentationStateElements(document, "style-target-hovered", "element-hovered")[0] ?? null)).toBeNull()
    expect(document.body.firstElementChild).toBe(target)
    expect(editor.toHTML(true)).toBe(before)
    expect(selection.anchorNode).toBe(document.body)
    expect(selection.anchorOffset).toBe(0)
    expect(selection.isCollapsed).toBe(true)
    editor.features.state.actions.discardHTMLSelectionEdit({type: "discardHTMLSelectionEdit"})
    editor.destroy()
  })

  it("uses the element outside nested mark-drawer wrappers as a collapsed selection's HTML root", () => {
    document.body.innerHTML = '<p class="authored ◆element-selected">Hello <b><i>world</i></b></p>'
    const editor = new DOMEditor()
    const text = document.querySelector("i")!.firstChild!
    document.getSelection()!.setBaseAndExtent(text, 2, text, 2)

    const result = editor.getActionHandler("beginHTMLSelectionEdit")({
      type: "beginHTMLSelectionEdit",
    }) as {html: string}

    expect(result.html).toBe('<p class="authored">Hello <b><i>world</i></b></p>')
    expect(result.html).not.toContain("◆")
    editor.getActionHandler("discardHTMLSelectionEdit")({type: "discardHTMLSelectionEdit"})
    editor.destroy()
  })

  it.each([...markNames, "strong", "em"])("never uses %s as the saved-path HTML root", tag => {
    document.body.replaceChildren()
    const paragraph = document.createElement("p")
    const mark = document.createElement(tag)
    mark.textContent = "Selected"
    paragraph.append(mark)
    document.body.append(paragraph)
    const editor = new DOMEditor()
    document.getSelection()!.setPosition(document.body, 0)

    const result = editor.getActionHandler("beginHTMLSelectionEdit")({
      type: "beginHTMLSelectionEdit",
      path: [0, 0],
    }) as {html: string}

    expect(result.html, tag).toBe(`<p><${tag}>Selected</${tag}></p>`)
    editor.getActionHandler("discardHTMLSelectionEdit")({type: "discardHTMLSelectionEdit"})
    editor.destroy()
  })

  it("uses a capture-selected widget as the HTML root despite a stale native caret", () => {
    document.body.innerHTML = '<p></p><figure><ww-graph nodes="3"></ww-graph></figure>'
    const editor = new DOMEditor()
    const widget = document.querySelector("ww-graph")!
    // Focus inside a widget captures it while the native caret stays behind.
    document.getSelection()!.setPosition(document.querySelector("p")!, 0)
    editor.features.selection.captureElement(widget, {preserveNativeSelection: true})
    expect(editor.features.selection.captureSelectedElement).toBe(widget)

    const result = editor.getActionHandler("beginHTMLSelectionEdit")({
      type: "beginHTMLSelectionEdit",
      path: [0],
    }) as {html: string}

    expect(result.html).toBe('<ww-graph nodes="3"></ww-graph>')
    expect(result.html).not.toContain("◆")
    editor.getActionHandler("setHTMLSelectionEditPending")({type: "setHTMLSelectionEditPending", pending: true})
    editor.getActionHandler("applyHTMLSelectionEdit")({
      type: "applyHTMLSelectionEdit",
      html: '<ww-graph nodes="4"></ww-graph>',
    })
    expect(editor.toHTML(true)).toBe('<p></p><figure id="figure"><ww-graph nodes="4"></ww-graph></figure>')
    editor.destroy()
  })

  it("uses a selected figure as the HTML root although the native caret stays inside it", () => {
    document.body.innerHTML = "<p>Before</p><figure><h2>Title</h2><p>Body</p></figure>"
    const editor = new DOMEditor()
    const figure = document.querySelector("figure")!
    document.getSelection()!.setPosition(figure.querySelector("p")!.firstChild!, 2)
    expect(editor.features.selection.selectSectionElement(figure)).toBe(true)

    const result = editor.getActionHandler("beginHTMLSelectionEdit")({
      type: "beginHTMLSelectionEdit",
    }) as {html: string}

    expect(result.html).toBe('<figure id="figure"><h2 id="title">Title</h2><p>Body</p></figure>')
    editor.getActionHandler("discardHTMLSelectionEdit")({type: "discardHTMLSelectionEdit"})
    editor.destroy()
  })

  it("uses the host selection path when focus leaves only an empty body selection", () => {
    document.body.innerHTML = "<p>First</p><figure id=\"figure\"><p>Selected</p></figure>"
    const editor = new DOMEditor()
    document.getSelection()!.setPosition(document.body, 0)

    const result = editor.getActionHandler("beginHTMLSelectionEdit")({
      type: "beginHTMLSelectionEdit",
      path: [1],
    }) as {html: string}

    expect(result.html).toBe("<figure id=\"figure\"><p>Selected</p></figure>")
    editor.getActionHandler("discardHTMLSelectionEdit")({type: "discardHTMLSelectionEdit"})
    editor.destroy()
  })

  it("rejects unsafe HTML before changing the pending selection and allows a corrected retry", () => {
    document.body.innerHTML = "<p>Before</p>"
    const editor = new DOMEditor()
    const paragraph = document.querySelector("p")!
    document.getSelection()!.setPosition(paragraph.firstChild!, 3)
    const begin = editor.getActionHandler("beginHTMLSelectionEdit")({
      type: "beginHTMLSelectionEdit",
    }) as {html: string}
    expect(begin.html).toBe("<p>Before</p>")

    editor.getActionHandler("setHTMLSelectionEditPending")({
      type: "setHTMLSelectionEditPending",
      pending: true,
    })

    expect(editor.features.state.isHTMLSelectionEditPending).toBe(true)
    expect(editor.isEditingLocked).toBe(true)
    expect(hasPresentationState(paragraph, "html-source-pending")).toBe(true)
    expect(editor.toHTML(true)).toBe("<p>Before</p>")
    const beforeInput = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText"})
    paragraph.dispatchEvent(beforeInput)
    expect(beforeInput.defaultPrevented).toBe(true)
    let failure: CustomEvent | undefined
    window.addEventListener(executeFailureEvent, event => failure = event as CustomEvent, {once: true})
    window.dispatchEvent(new MessageEvent("message", {
      data: {
        type: "undo",
        requestId: "html-pending-undo",
        bridgeNonce: editor.trustedScriptNonce,
      },
    }))
    expect(failure?.detail.error.message).toContain("Apply or discard")

    expect(() => editor.getActionHandler("applyHTMLSelectionEdit")({
      type: "applyHTMLSelectionEdit",
      html: '<section style="color: red" onclick="evil()"><p>After</p><style>body{display:none}</style><script>while(true){}</script></section>',
    })).toThrow("The document has not been changed")
    expect(editor.toHTML(true)).toBe("<p>Before</p>")
    expect(editor.features.state.isHTMLSelectionEditPending).toBe(true)
    expect(editor.isEditingLocked).toBe(true)
    const result = editor.getActionHandler("applyHTMLSelectionEdit")({
      type: "applyHTMLSelectionEdit",
      html: '<section style="color: red"><p>After</p></section>',
    }) as {status: string, removedUnsafeItems: number}

    expect(result.status).toBe("applied")
    expect(result.removedUnsafeItems).toBe(0)
    expect(editor.toHTML(true)).toBe("<p>After</p>")
    expect((presentationStateElements(document, "html-source-pending")[0] ?? null)).toBeNull()
    expect(editor.isEditingLocked).toBe(false)
    editor.destroy()
  })

  it("discards a pending HTML selection change without touching the document", () => {
    document.body.innerHTML = "<p>Keep</p>"
    const editor = new DOMEditor()
    document.getSelection()!.setPosition(document.querySelector("p")!.firstChild!, 2)
    editor.getActionHandler("beginHTMLSelectionEdit")({type: "beginHTMLSelectionEdit"})
    editor.getActionHandler("setHTMLSelectionEditPending")({
      type: "setHTMLSelectionEditPending",
      pending: true,
    })

    const result = editor.getActionHandler("discardHTMLSelectionEdit")({
      type: "discardHTMLSelectionEdit",
    }) as {status: string}

    expect(result.status).toBe("discarded")
    expect(editor.toHTML(true)).toBe("<p>Keep</p>")
    expect(editor.features.state.isHTMLSelectionEditPending).toBe(false)
    expect(editor.isEditingLocked).toBe(false)
    editor.destroy()
  })

  it("rejects applying a pending edit after the selected node is replaced", () => {
    document.body.innerHTML = "<p>Keep</p><blockquote>Elsewhere</blockquote>"
    const editor = new DOMEditor()
    const paragraph = document.querySelector("p")!
    document.getSelection()!.setPosition(paragraph.firstChild!, 2)
    editor.getActionHandler("beginHTMLSelectionEdit")({type: "beginHTMLSelectionEdit"})
    editor.getActionHandler("setHTMLSelectionEditPending")({
      type: "setHTMLSelectionEditPending",
      pending: true,
    })

    paragraph.replaceWith(document.createElement("p"))
    const apply = () => editor.getActionHandler("applyHTMLSelectionEdit")({
      type: "applyHTMLSelectionEdit",
      html: "<p>Changed</p>",
    })

    expect(apply).toThrow("The selected content changed before the HTML could be applied")
    expect(editor.toHTML(true)).toBe("<p></p><blockquote>Elsewhere</blockquote>")
    expect(editor.features.state.isHTMLSelectionEditPending).toBe(true)
    expect(editor.isEditingLocked).toBe(true)
    editor.getActionHandler("discardHTMLSelectionEdit")({type: "discardHTMLSelectionEdit"})
    expect(editor.isEditingLocked).toBe(false)
    editor.destroy()
  })

  it("allows unrelated edits while a pending HTML selection waits", () => {
    document.body.innerHTML = "<p>Keep</p><blockquote>Elsewhere</blockquote>"
    const editor = new DOMEditor()
    const paragraph = document.querySelector("p")!
    document.getSelection()!.setPosition(paragraph.firstChild!, 2)
    editor.getActionHandler("beginHTMLSelectionEdit")({type: "beginHTMLSelectionEdit"})
    editor.getActionHandler("setHTMLSelectionEditPending")({
      type: "setHTMLSelectionEditPending",
      pending: true,
    })
    document.querySelector("blockquote")!.textContent = "Updated"

    const result = editor.getActionHandler("applyHTMLSelectionEdit")({
      type: "applyHTMLSelectionEdit",
      html: "<p>Changed</p>",
    }) as {status: string}

    expect(result.status).toBe("applied")
    expect(editor.toHTML(true)).toBe("<p>Changed</p><blockquote>Updated</blockquote>")
    editor.destroy()
  })
})
