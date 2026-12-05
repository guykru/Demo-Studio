import { join } from 'node:path'

export const defaultLibraryRoot = (documentsDir: string): string => join(documentsDir, 'Demo Studio')
export const jobsFile = (userData: string): string => join(userData, 'jobs.json')
export const jobsRoot = (userData: string): string => join(userData, 'jobs')
