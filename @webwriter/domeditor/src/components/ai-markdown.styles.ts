import {css} from "lit"

/** Typography for AI answers (ai-markdown.ts), including code blocks and MathML formulas. */
export const aiMarkdownStyles = css`
  .markdown {line-height: 1.6}
  .markdown > :first-child {margin-top: 0}
  .markdown > :last-child {margin-bottom: 0}
  .markdown p {margin: 0 0 .7em}
  .markdown h1, .markdown h2, .markdown h3, .markdown h4, .markdown h5, .markdown h6 {margin: 1.1em 0 .45em; line-height: 1.3; font-weight: 600}
  .markdown h1 {font-size: 1.25em}
  .markdown h2 {font-size: 1.13em}
  .markdown h3 {font-size: 1.03em}
  .markdown h4, .markdown h5, .markdown h6 {font-size: 1em}
  .markdown ul, .markdown ol {margin: 0 0 .7em; padding-left: 1.4em}
  .markdown li {margin: .2em 0}
  .markdown li > p {margin: 0 0 .3em}
  .markdown li > ul, .markdown li > ol {margin: .2em 0 .2em}
  .markdown li:has(> input[type=checkbox]) {list-style: none; margin-left: -1.2em}
  .markdown blockquote {margin: 0 0 .7em; padding: .1em 0 .1em .85em; border-left: 3px solid #d5dde7; color: #526b86}
  .markdown hr {margin: 1.1em 0; border: 0; border-top: 1px solid #e1e7ee}
  .markdown a {color: #1e5fae; text-decoration: underline; text-underline-offset: 2px}
  .markdown a:hover {color: #123f75}
  .markdown strong {font-weight: 600}
  .markdown :not(pre) > code {padding: .1em .32em; border-radius: .3em; background: #e4e7eb; font: .88em/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; overflow-wrap: anywhere}
  .markdown .code-block {margin: 0 0 .8em; border: 1px solid #dde2e8; border-radius: .6rem; background: #fff; overflow: hidden}
  .markdown .code-language {padding: .3rem .75rem; border-bottom: 1px solid #e9eef3; color: #7d8998; font-size: .72em; font-weight: 500}
  .markdown pre {margin: 0; padding: .65rem .75rem; overflow-x: auto; font: .8em/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; tab-size: 2}
  .markdown pre code {white-space: pre}
  .markdown .table-wrap, .markdown table {display: block; max-width: 100%; overflow-x: auto}
  .markdown table {margin: 0 0 .8em; border-collapse: collapse; font-size: .92em}
  .markdown th, .markdown td {padding: .3em .6em; border: 1px solid #d7dce2; text-align: left; vertical-align: top}
  .markdown th {background: #e9ebee; font-weight: 600}
  .markdown th[align=center], .markdown td[align=center] {text-align: center}
  .markdown th[align=right], .markdown td[align=right] {text-align: right}
  .markdown math {font-size: 1.08em}
  .markdown .math-display {margin: .2em 0 .8em; overflow-x: auto; overflow-y: hidden; padding: .2em 0}
  .markdown .math-display math {display: block math}
  .markdown .math-error {color: #a23a2c}
  .markdown .math-pending {background: none; padding: 0; color: #526b86}

`
