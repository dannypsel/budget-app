import { createContext, useLayoutEffect, useState } from 'react'

const key = 'pocketlens.privacyMode'
export const PrivacyContext = createContext({ masked: false, toggle: () => {} })

// Browser tooltips render outside the document and ignore its font.
function maskTitles() {
  const originals = new Map<Element, string>()
  function update(el: Element) {
    const title = el.getAttribute('title')
    if (title && /\d/.test(title)) {
      originals.set(el, title)
      el.setAttribute('title', title.replace(/\d/g, '•'))
    } else if (title !== originals.get(el)?.replace(/\d/g, '•')) {
      originals.delete(el)
    }
  }
  function scan(el: Element) {
    update(el)
    el.querySelectorAll('[title]').forEach(update)
  }
  function restore(el: Element) {
    const original = originals.get(el)
    if (original && el.getAttribute('title') === original.replace(/\d/g, '•')) {
      el.setAttribute('title', original)
    }
    originals.delete(el)
  }
  scan(document.body)
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'attributes') update(record.target as Element)
      for (const node of record.addedNodes) if (node instanceof Element) scan(node)
      for (const node of record.removedNodes) {
        if (node instanceof Element && !node.isConnected) {
          restore(node)
          node.querySelectorAll('[title]').forEach(restore)
        }
      }
    }
  })
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] })
  return () => {
    observer.disconnect()
    originals.forEach((_, el) => restore(el))
  }
}

export function usePrivacyMode() {
  const [masked, setMasked] = useState(() => {
    try {
      return localStorage.getItem(key) === '1'
    } catch {
      return false
    }
  })
  useLayoutEffect(() => {
    try {
      localStorage.setItem(key, masked ? '1' : '0')
    } catch {
      // Still works in memory when browser storage is blocked.
    }
    if (!masked) return
    document.documentElement.setAttribute('data-mask-numbers', '')
    const restore = maskTitles()
    return () => {
      document.documentElement.removeAttribute('data-mask-numbers')
      restore()
    }
  }, [masked])
  return { masked, toggle: () => setMasked(previous => !previous) }
}
