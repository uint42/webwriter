import {clearPresentationState, setPresentationState} from "../presentation-state.js"
import {EditorFeature} from "."
import {isMarkElement} from "../marks"
import {captureRangeIdentity, cloneRangeContents, nodeAtPath} from "../utility"

const maximumHTMLLength = 1_000_000

const checkedHTML = (html: unknown) => {
  if(typeof html !== "string") throw new TypeError("Provide HTML as a string")
  if(html.length > maximumHTMLLength) throw new RangeError("The HTML is too large to apply safely")
  return html
}

const serializeFragment = (fragment: DocumentFragment) => {
  const container = fragment.ownerDocument.createElement("div")
  container.append(fragment)
  return container.innerHTML
}

export class StateFeature extends EditorFeature {
  private htmlEditRange: Range | null = null
  private htmlEditSnapshot: string | null = null
  private htmlEditIdentity = new Set<Node>()
  private htmlEditPending = false
  private readonly htmlEditTargets = new Set<HTMLElement>()
  private readonly htmlEditLock = {}

  private assertLayoutChildren(parent: Element, children: readonly Node[]) {
    if(!this.editor.schema.allowsLayoutChange(parent, children)) {
      throw new Error("The change would break the document layout. Use the layout's container elements and keep their required children.")
    }
  }

  private assertLayoutReplacement(range: Range, nodes: readonly Node[]) {
    const parent = range.startContainer
    if(parent === range.endContainer && parent instanceof Element) {
      const children = Array.from(parent.childNodes)
      this.assertLayoutChildren(parent, [
        ...children.slice(0, range.startOffset),
        ...nodes,
        ...children.slice(range.endOffset),
      ])
    }
    else if(!this.editor.features.board.allowsSelection(range) || !this.editor.features.slides.allowsSelection(range)) {
      throw new Error("Select content within one layout item before replacing it.")
    }
  }

  get isHTMLSelectionEditPending() {
    return this.htmlEditPending
  }

  allowsActionDuringHTMLSelectionEdit(type: string) {
    return !this.htmlEditPending || [
      "setHTMLSelectionEditPending",
      "applyHTMLSelectionEdit",
      "discardHTMLSelectionEdit",
    ].includes(type)
  }

  private elementAtPath(path: number[] | undefined) {
    if(!path) return null
    const node = nodeAtPath(document.body, path)
    return node instanceof Element ? node : node?.parentElement ?? null
  }

  /** The nearest authored element which can serve as an HTML-editing root.
   * Mark-drawer wrappers are formatting belonging to their containing root. */
  private htmlSelectionRoot(node: Node | null) {
    let element = node?.nodeType === Node.TEXT_NODE ? node.parentElement : node as Element | null
    while(element && isMarkElement(element)) element = element.parentElement
    return element
  }

  private selectedHTMLRange(fallbackPath?: number[]) {
    // Captured widgets and selected sections are owned independently of the
    // native range, which may still hold a caret beside or inside them.
    const {captureSelectedElement, selectedSectionElement} = this.editor.features.selection
    const owned = captureSelectedElement ?? selectedSectionElement
    if(owned) {
      const range = document.createRange()
      range.selectNode(owned)
      return range
    }
    const selection = document.getSelection()
    const hasSelection = Boolean(selection?.rangeCount && selection.anchorNode
      && document.body.contains(selection.anchorNode))
    if(hasSelection) {
      const range = selection!.getRangeAt(0).cloneRange()
      if(!range.collapsed) return range
      const container = this.htmlSelectionRoot(range.startContainer)
      if(container && container !== document.body && document.body.contains(container)) {
        range.selectNode(container)
        return range
      }
    }

    const fallback = this.htmlSelectionRoot(this.elementAtPath(fallbackPath))
    const range = document.createRange()
    if(fallback && fallback !== document.body && document.body.contains(fallback)) range.selectNode(fallback)
    else range.selectNodeContents(document.body)
    return range
  }

  private serializeHTMLRange(range: Range) {
    const fragment = cloneRangeContents(range)
    this.editor.clearEditingArtifacts(fragment)
    return serializeFragment(fragment)
  }

  private isCurrentHTMLSelection(range: Range) {
    if(!range.startContainer.isConnected || !range.endContainer.isConnected) return false
    for(const node of this.htmlEditIdentity) if(!node.isConnected) return false
    return this.htmlEditSnapshot === this.serializeHTMLRange(range)
  }

  private pendingHTMLTargets(range: Range) {
    const exactChild = range.startContainer === range.endContainer
      && range.startContainer instanceof Element
      && range.endOffset === range.startOffset + 1
      ? range.startContainer.childNodes.item(range.startOffset)
      : null
    if(exactChild instanceof HTMLElement) return [exactChild]
    const common = range.commonAncestorContainer instanceof HTMLElement
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement
    if(common && common !== document.body) return [common]
    const children = Array.from(document.body.children).filter(element => {
      try {
        return range.intersectsNode(element)
      }
      catch {
        return false
      }
    }) as HTMLElement[]
    return children.length ? children : [document.body]
  }

  private markHTMLSelectionPending() {
    const range = this.htmlEditRange
    if(!range) throw new Error("HTML selection editing has not started")
    this.pendingHTMLTargets(range).forEach(target => {
      setPresentationState(target, "html-source-pending")
      this.htmlEditTargets.add(target)
    })
    setPresentationState(document.documentElement, "html-source-review-active")
    this.editor.lockEditing(this.htmlEditLock)
    this.htmlEditPending = true
  }

  private clearHTMLSelectionPending() {
    this.htmlEditTargets.forEach(target => {
      clearPresentationState(target, "html-source-pending")
    })
    this.htmlEditTargets.clear()
    clearPresentationState(document.documentElement, "html-source-review-active")
    this.editor.unlockEditing(this.htmlEditLock)
    this.htmlEditPending = false
  }

  private restoreHTMLRange() {
    const range = this.htmlEditRange
    if(!range?.startContainer.isConnected || !range.endContainer.isConnected) return false
    const selection = document.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    return true
  }

  private discardHTMLSelectionEdit() {
    const pending = this.htmlEditPending
    this.clearHTMLSelectionPending()
    if(pending) this.restoreHTMLRange()
    this.htmlEditRange = null
    this.htmlEditSnapshot = null
    this.htmlEditIdentity.clear()
    return {status: "discarded" as const}
  }

  private applyHTMLSelectionEdit(html: string) {
    if(!this.htmlEditPending || !this.htmlEditRange) {
      throw new Error("There is no pending HTML selection change to apply")
    }
    const range = this.htmlEditRange
    if(!this.isCurrentHTMLSelection(range)) {
      throw new Error("The selected content changed before the HTML could be applied")
    }
    // Source edits must not normalize valid authored content into the import
    // schema. Reject unsafe replacements before touching the current range.
    const context = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement
    const {fragment, removedUnsafeItems} = this.editor.parseHTMLFragment(checkedHTML(html), false, false, context)
    if(removedUnsafeItems) throw new Error("Remove unsafe HTML or unsupported website sources before applying. The document has not been changed.")
    if(!fragment.hasChildNodes()) fragment.append(this.editor.schema.create())
    const nodes = Array.from(fragment.childNodes)
    this.assertLayoutReplacement(range, nodes)
    this.clearHTMLSelectionPending()
    try {
      range.deleteContents()
      range.insertNode(fragment)
      const selection = document.getSelection()
      selection?.removeAllRanges()
      const applied = document.createRange()
      if(nodes.length && nodes[0].parentNode && nodes.at(-1)?.parentNode) {
        applied.setStartBefore(nodes[0])
        applied.setEndAfter(nodes.at(-1)!)
      }
      else {
        applied.setStart(range.startContainer, Math.min(range.startOffset, range.startContainer.childNodes.length))
        applied.collapse(true)
      }
      selection?.addRange(applied)
      this.editor.normalizeSurroundingElements(range.startContainer, ...nodes)
      this.editor.doc.syncFromDOM()
      this.htmlEditRange = null
      this.htmlEditSnapshot = null
      this.htmlEditIdentity.clear()
      return {status: "applied" as const, removedUnsafeItems}
    }
    catch(error) {
      this.htmlEditRange = range
      this.markHTMLSelectionPending()
      throw error
    }
  }

  actions = {
    snapshotState: async ({}: {type: "snapshotState"}) => {
      const assets = await this.editor.snapshotMediaAssets(document, true)
      const snapshot = this.editor.doc.snapshot()
      return {...snapshot, ...(assets.length ? {assets} : {}), replicaSequence: this.editor.documentReplicaSequence}
    },
    serializeDocument: ({offline = false}: {type: "serializeDocument", offline?: boolean}) =>
      this.editor.serializeHTML(offline),
    captureDocumentRecovery: ({}: {type: "captureDocumentRecovery"}) =>
      this.editor.serializeRecoveryHTML(),
    beginHTMLSelectionEdit: ({path}: {type: "beginHTMLSelectionEdit", path?: number[]}) => {
      if(this.htmlEditPending) throw new Error("Apply or discard the pending HTML change first")
      if(path !== undefined && (!Array.isArray(path) || path.some(index => !Number.isInteger(index) || index < 0))) {
        throw new TypeError("The HTML selection path must contain non-negative integer indexes")
      }
      const range = this.selectedHTMLRange(path)
      this.htmlEditRange = range
      this.htmlEditSnapshot = this.serializeHTMLRange(range)
      this.htmlEditIdentity = captureRangeIdentity(range)
      return {html: this.htmlEditSnapshot}
    },
    setHTMLSelectionEditPending: ({pending}: {type: "setHTMLSelectionEditPending", pending: boolean}) => {
      if(typeof pending !== "boolean") throw new TypeError("The pending state must be a boolean")
      if(!this.htmlEditRange) throw new Error("HTML selection editing has not started")
      if(pending === this.htmlEditPending) return {pending}
      if(pending) this.markHTMLSelectionPending()
      else this.clearHTMLSelectionPending()
      return {pending}
    },
    applyHTMLSelectionEdit: ({html}: {type: "applyHTMLSelectionEdit", html: string}) =>
      this.applyHTMLSelectionEdit(html),
    discardHTMLSelectionEdit: ({}: {type: "discardHTMLSelectionEdit"}) =>
      this.discardHTMLSelectionEdit(),
  } as const

  disable() {
    if(!this.isEnabled) return
    this.clearHTMLSelectionPending()
    this.htmlEditRange = null
    this.htmlEditSnapshot = null
    this.htmlEditIdentity.clear()
    super.disable()
  }
}
