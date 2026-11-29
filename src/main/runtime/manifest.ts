import type { ModelId, SetupFlavor } from '@shared/ipc'

/**
 * Everything first-run setup downloads, with checksums. A file is only kept if
 * its SHA-256 matches, so a broken or tampered download can never be loaded.
 * Bump SETUP_VERSION when this list or engine/uv.lock changes, so installed
 * copies repair themselves on the next launch.
 */
export const SETUP_VERSION = 1

export interface ModelFile {
  id: ModelId
  label: string
  /** Path inside the models folder */
  path: string
  url: string
  bytes: number
  sha256: string
  optional: boolean
  licence: string
}

export const MODEL_FILES: ModelFile[] = [
  {
    id: 'rmvpe',
    label: 'Pitch tracker (RMVPE)',
    path: 'rmvpe/rmvpe.pt',
    url: 'https://huggingface.co/lj1995/VoiceConversionWebUI/resolve/main/rmvpe.pt',
    bytes: 181_184_272,
    sha256: '6d62215f4306e3ca278246188607209f09af3dc77ed4232efdd069798c4ec193',
    optional: false,
    licence: 'MIT',
  },
  {
    id: 'demucs',
    label: 'Fast voice separator (Demucs)',
    path: 'demucs/04573f0d-f3cf25b2.th',
    url: 'https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/04573f0d-f3cf25b2.th',
    bytes: 84_141_271,
    sha256: 'f3cf25b222c4eed7cd49dd8b2c9597d50c18bd154090f7b919cfa5f93cf22c49',
    optional: false,
    licence: 'MIT',
  },
  {
    id: 'melband',
    label: 'Quality voice separator (Mel-RoFormer)',
    path: 'mel_band_roformer/MelBandRoformer.ckpt',
    url: 'https://huggingface.co/KimberleyJSN/melbandroformer/resolve/main/MelBandRoformer.ckpt',
    bytes: 913_106_900,
    sha256: '87201f4d31afb5bc79993230fc49446918425574db48c01c405e44f365c7559e',
    optional: true,
    licence: 'MIT',
  },
]

/** Rough download size of Python + packages per build (for the setup screen). */
export const RUNTIME_BYTES: Record<SetupFlavor, number> = {
  cu130: 2_600_000_000,
  cpu: 450_000_000,
}

/** CUDA 13.0 wheels need NVIDIA driver 580 or newer. */
export const MIN_CUDA13_DRIVER = 580
