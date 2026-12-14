// highlight.js core with only the languages the workbench maps file types to.
import hljs from 'highlight.js/lib/core'
import javascript from 'highlight.js/lib/languages/javascript'
import typescript from 'highlight.js/lib/languages/typescript'
import json from 'highlight.js/lib/languages/json'
import css from 'highlight.js/lib/languages/css'
import scss from 'highlight.js/lib/languages/scss'
import less from 'highlight.js/lib/languages/less'
import xml from 'highlight.js/lib/languages/xml'
import markdown from 'highlight.js/lib/languages/markdown'
import python from 'highlight.js/lib/languages/python'
import bash from 'highlight.js/lib/languages/bash'
import yaml from 'highlight.js/lib/languages/yaml'
import ini from 'highlight.js/lib/languages/ini'
import nginx from 'highlight.js/lib/languages/nginx'
import swift from 'highlight.js/lib/languages/swift'
import go from 'highlight.js/lib/languages/go'
import rust from 'highlight.js/lib/languages/rust'
import java from 'highlight.js/lib/languages/java'
import kotlin from 'highlight.js/lib/languages/kotlin'
import c from 'highlight.js/lib/languages/c'
import cpp from 'highlight.js/lib/languages/cpp'
import csharp from 'highlight.js/lib/languages/csharp'
import php from 'highlight.js/lib/languages/php'
import ruby from 'highlight.js/lib/languages/ruby'
import sql from 'highlight.js/lib/languages/sql'
import diff from 'highlight.js/lib/languages/diff'
import powershell from 'highlight.js/lib/languages/powershell'
import lua from 'highlight.js/lib/languages/lua'
import dart from 'highlight.js/lib/languages/dart'
import r from 'highlight.js/lib/languages/r'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import makefile from 'highlight.js/lib/languages/makefile'

const LANGUAGES = {
  javascript, typescript, json, css, scss, less, xml, markdown, python, bash, yaml, ini, nginx,
  swift, go, rust, java, kotlin, c, cpp, csharp, php, ruby, sql, diff, powershell, lua, dart, r,
  dockerfile, makefile,
}
for (const [name, language] of Object.entries(LANGUAGES)) hljs.registerLanguage(name, language)

// Beyond this size highlighting every keystroke would lag typing.
export const HIGHLIGHT_LIMIT = 300 * 1024

export function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// Returns safe HTML: highlight.js escapes the source text it emits.
export function highlightCode(text, language) {
  if (!language || !hljs.getLanguage(language) || text.length > HIGHLIGHT_LIMIT) return escapeHtml(text)
  return hljs.highlight(text, { language, ignoreIllegals: true }).value
}
