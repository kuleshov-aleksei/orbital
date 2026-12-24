/// <reference types="unplugin-icons/types/vue3" />

interface ImportMetaEnv {
  readonly VITE_APP_VERSION: string
  /** Where the DeepFilterNet3 files are; default: the public updates bucket. */
  readonly VITE_DFN3_ASSETS_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
