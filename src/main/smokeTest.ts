import { app, type BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EngineClient } from './engine/engineClient'
import { writeMelodyWav, writeSineWav } from '../../tests/helpers/wav'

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

    // ---- Phase 2: library, import, playback --------------------------------
    await press('2')
    await shot('library-empty')
    check('library: empty state shown', await js<boolean>(`document.body.innerText.includes('Add your first song')`))

    const tone = join(outDir, 'Smoke Tone.wav')
    writeSineWav(tone, { freqHz: 440, seconds: 6, channels: 2 })
    const imported = await js<{ status: string; song?: { id: string; durationSec: number } }[]>(
      `window.muzi.library.importPaths([${JSON.stringify(tone)}])`,
    )
    const song = imported[0]?.song
    check('import: WAV imported', imported[0]?.status === 'imported' && Math.abs((song?.durationSec ?? 0) - 6) < 0.05, JSON.stringify(imported[0]?.status))
    const dup = await js<{ status: string }[]>(`window.muzi.library.importPaths([${JSON.stringify(tone)}])`)
    check('import: duplicate detected', dup[0]?.status === 'duplicate')
    const bad = await js<{ status: string; reason?: string }[]>(`window.muzi.library.importPaths(['C:\\\\Windows\\\\win.ini'])`)
    check('import: non-audio rejected', bad[0]?.status === 'failed', bad[0]?.reason)

    await wait(800)
    check('library: song listed', await js<boolean>(`document.body.innerText.includes('Smoke Tone')`))

    // Waveform decoded and drawn (canvas has non-transparent pixels)
    let drawn = 0
    for (let i = 0; i < 20 && drawn === 0; i++) {
      await wait(250)
      drawn = await js<number>(`(() => {
        const c = document.querySelector('[aria-label="Song position"] canvas')
        if (!c || !c.width) return 0
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
        let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++
        return n
      })()`)
    }
    check('playback: audio decoded, waveform drawn', drawn > 1000, `${drawn} px`)

    // Play for ~1.5 s and confirm the clock advanced
    await js(`document.querySelector('button[aria-label="Play"]').click()`)
    await wait(1500)
    const elapsed = await js<string>(`document.querySelector('[data-testid="elapsed"]').textContent`)
    const pauseShown = await js<boolean>(`!!document.querySelector('button[aria-label="Pause"]')`)
    check('playback: plays and clock advances', pauseShown && elapsed !== '0:00', elapsed)
    await shot('library-playing')
    await js(`document.querySelector('button[aria-label="Pause"]').click()`)

    // Media protocol: valid song served, anything else refused
    const okFetch = await js<number>(`fetch('muzi-media://song/${song?.id}/audio').then(r => r.status, () => -1)`)
    const badFetch = await js<number[]>(`Promise.all([
      fetch('muzi-media://song/../../Windows/win.ini').then(r => r.status, () => -1),
      fetch('muzi-media://song/${song?.id}/source.wav').then(r => r.status, () => -1),
      fetch('muzi-media://other/${song?.id}/audio').then(r => r.status, () => -1),
    ])`)
    check('protocol: library audio served', okFetch === 200, String(okFetch))
    check('protocol: other paths refused', badFetch.every((s) => s === 404 || s === -1), JSON.stringify(badFetch))

    // Remove
    if (song) await js(`window.muzi.library.remove(${JSON.stringify(song.id)})`)
    const left = await js<unknown[]>(`window.muzi.library.list()`)
    check('library: song removed', left.length === 0)

    // ---- Phase 3: analysis --------------------------------------------------
    const melodyPath = join(outDir, 'Smoke Melody.wav')
    writeMelodyWav(melodyPath)
    const imp = await js<{ status: string; song?: { id: string } }[]>(`window.muzi.library.importPaths([${JSON.stringify(melodyPath)}])`)
    const mid = imp[0]?.song?.id
    check('analysis: test song imported', !!mid)
    if (mid) {
      const idJs = JSON.stringify(mid)
      const statusOf = (): Promise<string> =>
        js<string>(`window.muzi.library.list().then(l => l.find(s => s.id === ${idJs})?.analysisStatus ?? 'missing')`)
      await wait(600)
      await js(`window.muzi.analysis.start(${idJs})`)
      let st = await statusOf()
      const t0 = Date.now()
      const phasesSeen = new Set<string>()
      while ((st === 'queued' || st === 'running') && Date.now() - t0 < 180_000) {
        await wait(400)
        const v = await js<string | null>(`document.querySelector('[data-testid="analysis-progress"] [role="progressbar"]')?.getAttribute('aria-valuetext') ?? null`)
        if (v) phasesSeen.add(v.replace(/^\d+% – /, ''))
        st = await statusOf()
      }
      check('analysis: flux progress bar follows real stages', phasesSeen.size >= 2, [...phasesSeen].join(' → '))
      const err = await js<string | null>(`window.muzi.library.list().then(l => l.find(s => s.id === ${idJs})?.analysisError ?? null)`)
      check('analysis: completes', st === 'done', `${st} in ${((Date.now() - t0) / 1000).toFixed(0)} s${err ? ` (${err})` : ''}`)

      const summary = await js<{ tonic?: { name: string }; stats?: { voicedRatio: number } } | null>(`window.muzi.analysis.get(${idJs})`)
      check('analysis: tonic is C', summary?.tonic?.name === 'C', JSON.stringify(summary?.tonic))
      const kinds = await js<number[]>(`Promise.all(['vocals','instrumental','pitch'].map(k => fetch('muzi-media://song/${mid}/' + k).then(r => r.status, () => -1)))`)
      check('analysis: stems + pitch served', kinds.every((s) => s === 200), JSON.stringify(kinds))
      const notes = await js<number[]>(`fetch('muzi-media://song/${mid}/pitch').then(r => r.json()).then(p => {
        const out = []; [0.5, 2.25, 4.0].forEach(a => { const v = p.midi.slice(Math.round((a + 0.3) / p.hopSec), Math.round((a + 1.2) / p.hopSec)).filter(x => x != null).sort((x, y) => x - y); out.push(v[v.length >> 1]) }); return out })`)
      check('analysis: melody C4 E4 G4 recovered', notes.length === 3 && [60, 64, 67].every((m, i) => Math.abs((notes[i] ?? 0) - m) < 0.1), JSON.stringify(notes))

      await press('2')
      await wait(1500)
      await shot('analysis-done')
      const pitchDrawn = await js<boolean>(`!!document.querySelector('canvas[aria-label="Reference pitch overview"]')`)
      check('analysis: pitch overview shown', pitchDrawn)

      // Library search (21st.dev Border Beam) still filters
      const typeSearch = (text: string): Promise<unknown> =>
        js(`(() => { const i = document.querySelector('input[placeholder^="Search title"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
      await typeSearch('zzz-no-such-song')
      await wait(300)
      const noMatch = await js<boolean>(`document.body.innerText.includes('No songs match')`)
      await typeSearch('melody')
      await wait(300)
      const found = await js<boolean>(`[...document.querySelectorAll('[role="option"]')].some(o => o.textContent.includes('Smoke Melody'))`)
      await typeSearch('')
      check('library: animated search filters songs', noMatch && found, `no-match ${noMatch}, found ${found}`)
      await js(`[...document.querySelectorAll('[role=radio]')].find(b => b.textContent === 'Vocals only')?.click()`)
      await wait(1500)
      const vocalsReady = await js<boolean>(`[...document.querySelectorAll('[role=radio]')].find(b => b.textContent === 'Vocals only')?.getAttribute('aria-checked') === 'true' && !!document.querySelector('button[aria-label="Play"]:not([disabled])')`)
      check('playback: vocals stem loads', vocalsReady)

      // Cancel a re-analysis: status returns to done, old results kept
      await js(`window.muzi.analysis.start(${idJs})`)
      await wait(2500)
      await js(`window.muzi.analysis.cancel(${idJs})`)
      let after = await statusOf()
      // A CPU-only PC finishes the current 8 s chunk first (up to ~15 s with the Quality model)
      for (let i = 0; i < 60 && after !== 'done'; i++) {
        await wait(500)
        after = await statusOf()
      }
      const stillServed = await js<number>(`fetch('muzi-media://song/${mid}/pitch').then(r => r.status, () => -1)`)
      check('analysis: cancel keeps previous result', after === 'done' && stillServed === 200, `${after}, pitch ${stillServed}`)

      // ---- Phase 4: Studio (fake microphone = the melody, voice only) ----------
      await js(`window.muzi.settings.set('studio.latencyMs', 0)`) // the fake mic has no acoustic delay
      await js(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Practise in Studio'))?.click()`)
      await wait(2500)
      check('studio: opens from Library', await js<boolean>(`!!document.querySelector('canvas[aria-label^="Live pitch graph"]')`))
      check('studio: dock hidden', await js<boolean>(`!document.querySelector('nav[aria-label="Main navigation"]')`))
      const micOn = await js<boolean>(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Mic on'))`)
      check('studio: microphone starts', micOn)
      // Regression: the installed app (file:// page) hid device names, so every mic read "Unnamed device"
      // (Chromium shows device names only when this permission check passes.)
      const micPermission = await js<string>(`navigator.permissions.query({ name: 'microphone' }).then(p => p.state)`)
      check('studio: microphone permission granted to our page (device names visible)', micPermission === 'granted', micPermission)

      // Tuner mode (paused): the readout follows the fake singer
      const heardNotes = await js<string[]>(`(async () => {
        const seen = new Set()
        for (let i = 0; i < 90; i++) { const t = document.querySelector('[data-testid="readout-you"]')?.textContent; if (t && t !== '–') seen.add(t); await new Promise(r => setTimeout(r, 100)) }
        return [...seen]
      })()`)
      const expected = ['C4', 'E4', 'G4', 'D4']
      check('studio: live pitch shows the sung notes', expected.filter((n) => heardNotes.includes(n)).length >= 3, heardNotes.join(' '))

      // Mic check: the fake singer is loud and clear, so the verdict should be good
      await js(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Studio settings'))?.click()`)
      await wait(500)
      await js(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Check microphone'))?.click()`)
      await wait(300)
      await js(`[...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent === 'Start')?.click()`)
      await wait(5600)
      const micResult = await js<string>(`document.querySelector('[data-testid="mic-check-result"]')?.textContent ?? ''`)
      check('studio: mic check reports a working mic', /microphone is fine/.test(micResult), micResult.slice(0, 120))
      await js(`[...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent === 'Close')?.click()`)
      await js(`document.querySelector('button[aria-label="Close settings"]')?.click()`)
      await wait(400)

      // Sync: restart the fake singer and the song together; voice should land on the reference
      const clickBtn = (text: string): Promise<unknown> => js(`[...document.querySelectorAll('button')].find(b => b.textContent.includes(${JSON.stringify(text)}))?.click()`)
      await clickBtn('Mic on')
      await wait(400)
      await clickBtn('Mic off')
      await js(`document.querySelector('button[aria-label="Play"]').click()`)
      const reads = await js<string[]>(`(async () => {
        const out = []
        for (let i = 0; i < 100; i++) { out.push(document.querySelector('[data-testid="readout-guidance"]')?.textContent ?? ''); await new Promise(r => setTimeout(r, 100)) }
        return out
      })()`)
      const graded = reads.filter((r) => ['On pitch', 'Sing higher', 'Sing lower'].includes(r))
      const onRatio = graded.length ? graded.filter((r) => r === 'On pitch').length / graded.length : 0
      check('studio: voice and song share one timeline (on pitch)', graded.length >= 30 && onRatio >= 0.6, `${graded.length} graded, ${Math.round(onRatio * 100)}% on pitch`)
      const clock = await js<string>(`document.querySelector('[data-testid="studio-time"]').textContent`)
      check('studio: playback clock advances', clock !== '0:00', clock)
      await shot('studio-singing')

      // Loop A–B
      await js(`document.querySelector('button[aria-label="Pause"]')?.click()`)
      await js(`document.querySelector('button[aria-label="Restart"]').click()`)
      await wait(200)
      await clickBtn('Set A')
      await js(`document.querySelector('button[aria-label="Forward 5 seconds"]').click()`)
      await clickBtn('Set B')
      await wait(300)
      check('studio: A–B loop set', await js<boolean>(`!!document.querySelector('button[aria-label="Stop looping"]')`))

      await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
      await wait(800)
      check('studio: Esc leaves and dock returns', await js<boolean>(`!!document.querySelector('nav[aria-label="Main navigation"]')`))

      // ---- Phase 5: a full take is scored automatically when the song ends ----
      await press('3')
      await wait(2500)
      await js(`document.querySelector('button[aria-label="Stop looping"]')?.click()`)
      await clickBtn('Mic on') // restart the fake singer in step with the song
      await wait(400)
      await clickBtn('Mic off')
      await js(`document.querySelector('button[aria-label="Play"]').click()`)
      let onReport = false
      for (let i = 0; i < 40 && !onReport; i++) {
        await wait(500)
        onReport = await js<boolean>(`!!document.querySelector('[data-testid="report-score"]')`)
      }
      check('report: opens automatically when the song ends', onReport)
      await wait(2200) // let the score count up
      const score = Number(await js<string>(`document.querySelector('[data-testid="report-score"]')?.textContent ?? '0'`))
      check('report: accurate singer scores high', score >= 85, String(score))
      const fbCount = await js<number>(`document.querySelectorAll('[data-testid="report-feedback"] li').length`)
      check('report: feedback given', fbCount >= 2, `${fbCount} items`)
      check('report: comparison graph drawn', await js<boolean>(`!!document.querySelector('canvas[aria-label="Your take compared with the original melody"]')`))
      const noRec = await js<string>(`document.querySelector('[data-testid="no-recording"]')?.textContent ?? ''`)
      check('report: a take without recording explains how to record', /Record voice/.test(noRec), noRec.slice(0, 70))
      await shot('report')
      await js(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Delete take'))?.click()`)
      await wait(400)
      const reportAsks = await js<boolean>(`!!document.querySelector('[role="alertdialog"]')`)
      await js(`[...document.querySelectorAll('[role="alertdialog"] button')].find(b => b.textContent === 'Cancel')?.click()`)
      await wait(400)
      check('report: delete asks for confirmation, cancel keeps the take', reportAsks && (await js<unknown[]>(`window.muzi.sessions.list()`)).length === 1)
      const list = await js<{ overall: number }[]>(`window.muzi.sessions.list()`)
      check('progress: session saved', list.length === 1 && list[0]!.overall === score, JSON.stringify(list.map((s) => s.overall)))

      // "Finish & score" with almost nothing sung explains instead of saving
      await press('3')
      await wait(2000)
      await clickBtn('Finish & score')
      await wait(800)
      const msg = await js<string>(`document.querySelector('[data-testid="finish-msg"]')?.textContent ?? ''`)
      check('studio: too-short take explained, not saved', /few seconds/.test(msg) && (await js<unknown[]>(`window.muzi.sessions.list()`)).length === 1, msg.slice(0, 80))

      // Delete a take from Progress (with confirmation)
      await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
      await wait(600)
      await press('4')
      await wait(800)
      await js(`document.querySelector('[data-testid="session-list"] button[aria-label^="Delete take"]')?.click()`)
      await wait(400)
      const asked = await js<boolean>(`!!document.querySelector('[role="alertdialog"]')`)
      await js(`[...document.querySelectorAll('[role="alertdialog"] button')].find(b => b.textContent === 'Delete')?.click()`)
      await wait(800)
      const remaining = await js<unknown[]>(`window.muzi.sessions.list()`)
      const rows = await js<number>(`document.querySelectorAll('[data-testid="session-list"] li').length`)
      check('progress: take deleted after confirmation', asked && remaining.length === 0 && rows === 0, `confirm ${asked}, left ${remaining.length}, rows ${rows}`)

      // ---- Speed and key (Rubber Band) -------------------------------------------
      await press('3')
      await wait(2500)
      const waitReady = async (label: string): Promise<{ sawProgress: boolean; ms: number }> => {
        const t0 = Date.now()
        let sawProgress = false
        while (Date.now() - t0 < 120_000) {
          // busy covers the click-settling delay as well as the render itself
          const busy = await js<boolean>(`document.querySelector('[data-testid="speed-key"]')?.dataset.busy === 'yes'`)
          sawProgress ||= await js<boolean>(`!!document.querySelector('[data-testid="variant-progress"]')`)
          if (!busy && Date.now() - t0 > 300) break
          await wait(150)
        }
        console.log(`[smoke] (${label} ready after ${Date.now() - t0} ms)`)
        return { sawProgress, ms: Date.now() - t0 }
      }
      await js(`(() => { const s = document.querySelector('select[aria-label="Practice speed"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '80'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
      const sp = await waitReady('80% speed')
      // The clock shows song time, so at 80 % it advances 0.8 s per real second
      await js(`document.querySelector('button[aria-label="Restart"]').click()`)
      await js(`document.querySelector('button[aria-label="Play"]').click()`)
      await wait(7000)
      const clock80 = await js<string>(`document.querySelector('[data-testid="studio-time"]').textContent`)
      await js(`document.querySelector('button[aria-label="Pause"]')?.click()`)
      check('speed: 80% renders and plays slower (7 s real → 0:05 song)', sp.sawProgress && clock80 === '0:05', clock80)
      await js(`document.querySelector('button[aria-label="Key down a semitone"]').click()`)
      await wait(150)
      await js(`document.querySelector('button[aria-label="Key down a semitone"]').click()`)
      await waitReady('key -2')
      const keyText = await js<string>(`document.querySelector('[data-testid="key-value"]').textContent`)
      check('key: set to −2', keyText === '−2', keyText)

      await js(`document.querySelector('button[aria-label="Restart"]').click()`)
      await js(`document.querySelector('button[aria-label="Play"]').click()`)
      const targets = await js<string[]>(`(async () => {
        const seen = new Set()
        for (let i = 0; i < 70; i++) { const t = document.querySelector('[data-testid="readout-you"]')?.parentElement?.previousElementSibling?.querySelector('div:last-child')?.textContent; if (t && t !== '–') seen.add(t); await new Promise(r => setTimeout(r, 100)) }
        return [...seen]
      })()`)
      const shifted = ['A♯3', 'D4', 'F4', 'C4']
      check('key: target notes shifted down 2 semitones', targets.length >= 2 && targets.every((t) => shifted.includes(t)), targets.join(' '))

      await clickBtn('Finish & score')
      let reportUp = false
      for (let i = 0; i < 20 && !reportUp; i++) {
        await wait(300)
        reportUp = await js<boolean>(`!!document.querySelector('[data-testid="report-practice-settings"]')`)
      }
      const chip = await js<string>(`document.querySelector('[data-testid="report-practice-settings"]')?.textContent ?? ''`)
      check('report: shows practice speed and key', /80% speed, key −2/.test(chip), chip)
      await shot('report-speed-key')

      // ---- Regression: playback must never stack (bug reported 2026-11-29) ----------
      await press('3')
      await wait(2500)
      const stack = await js<{ afterDoublePlay: number; afterSpaceOnButton: number; afterToggles: [number, string]; afterPause: number }>(`(async () => {
        const s = window.__muziStudio
        const w = (ms) => new Promise((r) => setTimeout(r, ms))
        s.pause()
        await s.context().suspend()                // slow device wake-up, like Bluetooth
        await Promise.all([s.play(), s.play()])    // two starts at once
        await w(300)
        const afterDoublePlay = s.activeSources()
        s.pause(); await w(100)
        const btn = document.querySelector('button[aria-label="Play"]')
        btn.focus()
        btn.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true }))
        btn.click()                                // what the browser does for Space on a focused button
        await w(400)
        const afterSpaceOnButton = s.activeSources()
        for (let i = 0; i < 7; i++) { s.toggle(); await w(15) }
        await w(400)
        const afterToggles = [s.activeSources(), s.getSnapshot().status]
        s.pause(); await w(100)
        return { afterDoublePlay, afterSpaceOnButton, afterToggles, afterPause: s.activeSources() }
      })()`)
      const consistent = (stack.afterToggles[0] === 2 && stack.afterToggles[1] === 'playing') || (stack.afterToggles[0] === 0 && stack.afterToggles[1] !== 'playing')
      check(
        'regression: no stacked playback (double play, Space on focused button, rapid toggles)',
        stack.afterDoublePlay === 2 && stack.afterSpaceOnButton === 2 && consistent && stack.afterPause === 0,
        JSON.stringify(stack),
      )

      // ---- Regression: rapid key clicks render only the final key ------------------
      const keyBefore = await js<string>(`document.querySelector('[data-testid="key-value"]').textContent`)
      for (let i = 0; i < 3; i++) {
        await js(`document.querySelector('button[aria-label="Key down a semitone"]').click()`)
        await wait(120)
      }
      await wait(1000)
      await waitReady('key −3 more')
      const keyAfter = await js<string>(`document.querySelector('[data-testid="key-value"]').textContent`)
      const keyErr = await js<string>(`[...document.querySelectorAll('p.text-destructive')].map(p => p.textContent).join(' ')`)
      const toNum = (t: string): number => (t === 'Original' ? 0 : Number(t.replace('−', '-')))
      check('regression: rapid key clicks settle on the last one, no error', toNum(keyAfter) === toNum(keyBefore) - 3 && !keyErr, `${keyBefore} → ${keyAfter}${keyErr ? ` · ${keyErr}` : ''}`)

      // ---- Voice recording and replay ------------------------------------------------
      const recBtn = `[...document.querySelectorAll('button')].find(b => /Record voice|Recording/.test(b.textContent))`
      check('recording: off by default', await js<boolean>(`${recBtn}?.getAttribute('aria-pressed') === 'false'`))
      await js(`${recBtn}.click()`)
      await wait(300)
      check('recording: REC indicator when on', await js<boolean>(`!!document.querySelector('[data-testid="rec-indicator"]')`))
      await js(`document.querySelector('button[aria-label="Restart"]').click()`)
      await js(`document.querySelector('button[aria-label="Play"]').click()`)
      await wait(6500)
      await clickBtn('Finish & score')
      let replayUp = false
      for (let i = 0; i < 30 && !replayUp; i++) {
        await wait(300)
        replayUp = await js<boolean>(`!!document.querySelector('[data-testid="replay-panel"]')`)
      }
      check('recording: report offers Listen back', replayUp)
      const latest = (await js<{ id: string; songId: string }[]>(`window.muzi.sessions.list()`))[0]!
      const recInfo = await js<{ format: string; seconds: number; startSample: number; sampleRate: number } | null>(`window.muzi.sessions.get(${JSON.stringify(latest.id)}).then(d => d.recording)`)
      check(
        'recording: saved as compressed Opus, ~6 s, starting near the song start',
        !!recInfo && recInfo.format === 'opus' && recInfo.seconds > 4 && recInfo.seconds < 8 && recInfo.startSample / recInfo.sampleRate < 1,
        JSON.stringify(recInfo),
      )
      const voiceRms = await js<number>(`(async () => {
        const r = await fetch('muzi-media://song/${latest.songId}/session/${latest.id}/voice')
        if (!r.ok) return -r.status
        const buf = await new OfflineAudioContext(1, 1, 24000).decodeAudioData(await r.arrayBuffer())
        const d = buf.getChannelData(0); let s = 0; for (let i = 0; i < d.length; i++) s += d[i] * d[i]
        return Math.sqrt(s / d.length)
      })()`)
      check('recording: contains the voice (not silence)', voiceRms > 0.02, voiceRms.toFixed(3))
      await js(`document.querySelector('button[aria-label="Play replay"]').click()`)
      await wait(1500)
      const replayT = await js<string>(`document.querySelector('[data-testid="replay-time"]').textContent`)
      await js(`document.querySelector('button[aria-label="Pause replay"]')?.click()`)
      check('recording: replay plays', replayT !== '0:00', replayT)
      await shot('report-replay')

      await press('3')
      await wait(1500)
      check('recording: consent resets each Studio visit', await js<boolean>(`${recBtn}?.getAttribute('aria-pressed') === 'false'`))
      await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
      await wait(500)

      await press('5')
      await wait(800)
      const before = await js<string>(`document.querySelector('[data-testid="privacy-recordings"]').textContent`)
      await js(`[...document.querySelectorAll('[data-testid="privacy-recordings"] button')].find(b => b.textContent.includes('Delete all'))?.click()`)
      await wait(300)
      await js(`[...document.querySelectorAll('[role="alertdialog"] button')].find(b => b.textContent === 'Delete')?.click()`)
      await wait(600)
      const stats = await js<{ count: number }>(`window.muzi.sessions.recordingStats()`)
      const kept = await js<{ overall: number; recording: unknown } | null>(`window.muzi.sessions.get(${JSON.stringify(latest.id)})`)
      check('privacy: delete all recordings keeps the scores', /1 take/.test(before) && stats.count === 0 && !!kept && kept.recording === null, `${before.slice(0, 60)} → ${stats.count}`)

      // ---- Home (Phase 6): quick start, stats, warm-up orb on the real mic ----------
      await press('1')
      await wait(1800)
      const quick = await js<string>(`document.querySelector('[data-testid="quick-start"]')?.textContent ?? ''`)
      check('home: quick start offers the last practised song', /Continue practising/.test(quick) && /Smoke Melody/.test(quick), quick.slice(0, 80))
      const statsText = await js<string>(`document.querySelector('[data-testid="home-stats"]')?.textContent ?? ''`)
      check('home: stats shown', /Takes this week/.test(statsText) && /Best score/.test(statsText), statsText.slice(0, 90))
      await js(`document.querySelector('button[aria-label*="Press to start the microphone"]').click()`)
      let orbText = ''
      for (let i = 0; i < 40 && !/singing/.test(orbText); i++) {
        await wait(150)
        orbText = await js<string>(`document.querySelector('[data-testid="orb-status"]')?.textContent ?? ''`)
      }
      check('home: warm-up orb hears the voice and names the note', /You're singing [A-G]/.test(orbText), orbText)
      await shot('home')
      await js(`document.querySelector('button[aria-label*="Press to stop"]')?.click()`)
      const caption = await js<string>(`document.querySelector('[data-testid="coverflow-caption"]')?.textContent ?? ''`)
      check('home: recent-songs coverflow shows the song', /Smoke Melody/.test(caption) && /Ready to sing/.test(caption), caption.slice(0, 80))
      await js(`(() => { const f = document.querySelector('[aria-roledescription="carousel"] [tabindex="0"]'); f.focus(); f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })()`)
      await wait(2000)
      check('home: Enter on the centre cover opens the Studio', await js<boolean>(`!!document.querySelector('canvas[aria-label^="Live pitch graph"]')`))
    }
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
