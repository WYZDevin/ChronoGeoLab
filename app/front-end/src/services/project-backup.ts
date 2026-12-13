import type { FeatureCollection } from '@/interfaces/data-interfaces';
import type { DataSource } from '@/stores/data-slice';
import { deleteLargeFile, getLargeFile } from './large-file-cache';
import { CURRENT_VERSION, isLargeFileStub, type ProjectData } from './persistence-service';

export type BackupRequest = { jobId: number } & (
  | { action: 'export'; project: ProjectData; cached: Map<string, FeatureCollection> }
  | { action: 'import'; file: File }
);

export type BackupReply<T> = { jobId: number } & ({ result: T } | { error: string });

async function runBackupJob<T>(request: BackupRequest): Promise<T> {
  const worker = new Worker(new URL('./project-backup.worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise<T>((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<BackupReply<T>>) => {
        if (data.jobId !== request.jobId) return;
        if ('error' in data) reject(new Error(data.error));
        else resolve(data.result);
      };
      worker.onerror = () => reject(new Error('Could not process the project file.'));
      worker.postMessage(request);
    });
  } finally {
    worker.terminate();
  }
}

export async function exportProject(dataSources: Record<string, DataSource>, selectedIds: string[]) {
  // A newly uploaded dataset may still be writing to IndexedDB, or may only
  // be available in memory if browser storage is full.
  const cached = new Map<string, FeatureCollection>();
  for (const [id, source] of Object.entries(dataSources)) {
    if (!isLargeFileStub(source)) continue;
    const data = getLargeFile(id);
    if (data) cached.set(id, data);
  }

  const savedAt = new Date().toISOString();
  const project = { version: CURRENT_VERSION, dataSources, selectedIds, savedAt };
  const blob = await runBackupJob<Blob>({ jobId: 1, action: 'export', project, cached });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `time-geography-project-${savedAt.slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function importProject(file: File): Promise<ProjectData> {
  const project = await runBackupJob<ProjectData>({ jobId: 1, action: 'import', file });
  // The previous project may have used the same IDs with different data.
  for (const id of Object.keys(project.dataSources)) deleteLargeFile(id);
  return project;
}
