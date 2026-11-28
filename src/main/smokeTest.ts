import { app, type BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EngineClient } from './engine/engineClient'

/**
 * Development-only end-to-end smoke test. Enabled with MUZI_SMOKE_TEST=<output dir>.
 * Drives the real UI: visits every screen, toggles the theme, runs and cancels an
 * engine task through the same window.muzi API the UI uses, saves screenshots, then quits.
 */
export async function runSmokeTest(win: BrowserWindow, engine: EngineClient, outDir: string): Promise<void> {
  mkdirSync(outDir, { recursive: true })
  const results: { check: string; ok: boolean; detail?: string }[] = []
  const wc = win.webContents
  const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const js = <T>(code: string): Promise<T> => wc.executeJavaScript(code, true) as Promise<T>
  const shot = async (name: string): Promise<void> => {
    await wait(700) // let page transitions settle
    writeFileSync(join(outDir, `${name}.png`), (await wc.capturePage()).toPNG())
  }
  const check = (name: string, ok: boolean, detail?: string): void => {
    results.push({ check: name, ok, detail })
  }
  const press = (key: string, ctrl = true): Promise<void> =>
    js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', ctrlKey: ${ctrl} }))`)
  const heading = (): Promise<string> => js(`document.querySelector('main h1')?.textContent ?? ''`)

  try {
    check('bridge: window.muzi exposed', await js<boolean>(`typeof window.muzi?.engine?.status === 'function'`))
    check('isolation: no require in renderer', await js<boolean>(`typeof window.require === 'undefined' && typeof window.process === 'undefined'`))

    await engine.start().catch(() => {})
    const status = engine.getStatus()
    check('engine: ready', status.state === 'ready', status.detail)

    const screens: [string, string][] = [['1', 'home'], ['2', 'library'], ['3', 'studio'], ['4', 'progress'], ['5', 'settings']]
    for (const [key, name] of screens) {
      await press(key)
      await shot(`screen-${name}`)
      check(`nav: Ctrl+${key} → ${name}`, (await heading()).length > 0, await heading())
      if (name === 'studio') {
        check('studio: dock hidden', await js<boolean>(`!document.querySelector('nav[aria-label="Main navigation"]')`))
      }
    }

    // Engine round trip + progress + cancellation, through the preload API
    const r = await js<{ ok: boolean; result?: { steps: number } }>(`window.muzi.engine.runDemoTask(1)`)
    check('engine: demo task completes', r.ok && r.result?.steps === 20, JSON.stringify(r))
    const cancelled = await js<{ cancelled?: boolean; ms: number }>(`(async () => {
      let id = null
      const off = window.muzi.engine.onProgress((p) => { id = p.taskId })
      const t0 = performance.now()
      const run = window.muzi.engine.runDemoTask(30)
      while (!id) await new Promise((r) => setTimeout(r, 20))
      await window.muzi.engine.cancel(id)
      const res = await run
      off()
      return { cancelled: res.cancelled, ms: Math.round(performance.now() - t0) }
    })()`)
    check('engine: cancel stops task quickly', cancelled.cancelled === true && cancelled.ms < 3000, `${cancelled.ms} ms`)

    // Theme persists through SQLite
    await js(`window.muzi.theme.apply('light')`)
    await wait(300)
    await shot('screen-settings-light')
    check('theme: light saved', (await js<string>(`window.muzi.settings.get('appearance.theme')`)) === 'light')
    check('theme: <html> painted light', await js<boolean>(`document.documentElement.classList.contains('light')`))
    await js(`window.muzi.theme.apply('dark')`)

    // Security: invalid input is rejected by main
    const rejected = await js<boolean>(`window.muzi.settings.set('appearance.theme', 'purple').then(() => false, () => true)`)
    check('security: invalid setting rejected', rejected)
  } catch (err) {
    check('smoke test crashed', false, String(err))
  }

  const failed = results.filter((r) => !r.ok)
  writeFileSync(join(outDir, 'results.json'), JSON.stringify(results, null, 2))
  for (const r of results) console.log(`[smoke] ${r.ok ? 'PASS' : 'FAIL'}  ${r.check}${r.detail ? `  (${r.detail})` : ''}`)
  console.log(`[smoke] ${results.length - failed.length}/${results.length} passed`)
  process.exitCode = failed.length ? 1 : 0
  app.quit()
}
