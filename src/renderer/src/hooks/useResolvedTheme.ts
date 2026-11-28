import { useEffect, useState } from 'react'

/** 'light' or 'dark', following Muzi's theme switch (the `light` class on <html>). */
export function useResolvedTheme(): 'light' | 'dark' {
  const read = (): 'light' | 'dark' => (document.documentElement.classList.contains('light') ? 'light' : 'dark')
  const [theme, setTheme] = useState(read)
  useEffect(() => {
    const mo = new MutationObserver(() => setTheme(read()))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => mo.disconnect()
  }, [])
  return theme
}
