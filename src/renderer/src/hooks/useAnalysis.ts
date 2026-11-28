import { useEffect, useState } from 'react'
import { mediaUrl, type AnalysisProgress, type AnalysisStatus, type AnalysisSummary, type PitchData } from '@shared/ipc'

/** Live progress for one song while it is being analysed. */
export function useAnalysisProgress(songId: string): AnalysisProgress | null {
  const [progress, setProgress] = useState<AnalysisProgress | null>(null)
  useEffect(() => {
    setProgress(null)
    return window.muzi.analysis.onProgress((p) => {
      if (p.songId === songId) setProgress(p)
    })
  }, [songId])
  return progress
}

/** The stored analysis summary, refreshed whenever the status changes. */
export function useAnalysisSummary(songId: string, status: AnalysisStatus): AnalysisSummary | null {
  const [summary, setSummary] = useState<AnalysisSummary | null>(null)
  useEffect(() => {
    let live = true
    void window.muzi.analysis.get(songId).then((s) => live && setSummary(s))
    return () => {
      live = false
    }
  }, [songId, status])
  return summary
}

/** The reference pitch contour (pitch.json), once analysis is done. */
export function usePitchData(songId: string, ready: boolean, version: number | undefined): PitchData | null {
  const [data, setData] = useState<PitchData | null>(null)
  useEffect(() => {
    setData(null)
    if (!ready) return
    let live = true
    fetch(mediaUrl(songId, 'pitch'))
      .then((r) => (r.ok ? (r.json() as Promise<PitchData>) : null))
      .then((d) => live && setData(d))
      .catch(() => live && setData(null))
    return () => {
      live = false
    }
  }, [songId, ready, version])
  return data
}
