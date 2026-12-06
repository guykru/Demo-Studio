import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { StudioApi } from '../shared/types'

const invoke = <T>(channel: string, ...args: unknown[]): Promise<T> => ipcRenderer.invoke(channel, ...args) as Promise<T>
const subscribe = <T>(channel: string, cb: (payload: T) => void): (() => void) => {
  const fn = (_e: unknown, payload: T): void => cb(payload)
  ipcRenderer.on(channel, fn)
  return () => { ipcRenderer.removeListener(channel, fn) }
}

const api: StudioApi = {
  env: {
    check: full => invoke('env:check', full === true),
    ensureChromium: () => invoke('env:ensureChromium'),
    status: () => invoke('env:status'),
    onStatus: cb => subscribe('env:status', cb),
    openLogin: () => invoke('env:openLogin'),
  },
  jobs: {
    list: () => invoke('jobs:list'),
    add: input => invoke('jobs:add', input),
    cancel: id => invoke('jobs:cancel', id),
    retry: id => invoke('jobs:retry', id),
    clearFinished: () => invoke('jobs:clearFinished'),
    onChanged: cb => subscribe('jobs:changed', cb),
    onProgress: cb => subscribe('jobs:progress', cb),
  },
  queue: { state: () => invoke('queue:state'), onState: cb => subscribe('queue:state', cb) },
  library: {
    list: () => invoke('library:list'),
    get: id => invoke('library:get', id),
    exportHtml: id => invoke('library:exportHtml', id),
    present: id => invoke('library:present', id),
    revise: (id, text) => invoke('library:revise', id, text),
    openFolder: id => invoke('library:openFolder', id),
  },
  settings: { get: () => invoke('settings:get'), set: s => invoke('settings:set', s), pickLibraryRoot: () => invoke('settings:pickLibraryRoot') },
  files: { pathFor: file => webUtils.getPathForFile(file) },
  metrics: { summary: () => invoke('metrics:summary') },
  update: { status: () => invoke('update:status'), check: () => invoke('update:check'), install: () => invoke('update:install'), onStatus: cb => subscribe('update:status', cb) },
  app: { onError: cb => subscribe('app:error', cb), openExternal: url => invoke('app:openExternal', url) },
}

contextBridge.exposeInMainWorld('studio', api)
