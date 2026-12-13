/// <reference lib="webworker" />
import type { FeatureCollection } from '@/interfaces/data-interfaces';
import type { DataSource } from '@/stores/data-slice';
import { isLargeFileStub, loadLargeFile, saveProject, type ProjectData } from './persistence-service';
import type { BackupRequest } from './project-backup';

type ProjectFile = ProjectData & { largeFileIds?: string[] };

function requireLargeFile(source: DataSource, data?: FeatureCollection): FeatureCollection {
  if (data?.type === 'FeatureCollection' && Array.isArray(data.features) && data.features.length === source.featureCount) return data;
  throw new Error(`The project is missing the full data for "${source.name}". Re-export from the browser that has the data, or upload the original file.`);
}

async function writeProject(project: ProjectData, cached: Map<string, FeatureCollection>): Promise<Blob> {
  const { dataSources, ...metadata } = project;
  const largeFileIds: string[] = [];
  const datasets: Blob[] = [];
  let delimiter = '';
  for (const [id, source] of Object.entries(dataSources)) {
    let data = source.data;
    if (isLargeFileStub(source)) {
      data = requireLargeFile(source, cached.get(id) ?? await loadLargeFile(id));
      largeFileIds.push(id);
    }
    // Serialize one dataset at a time so the export only needs one JSON string
    // of dataset size at a time.
    datasets.push(new Blob([delimiter, JSON.stringify(id), ':', JSON.stringify({ ...source, data })]));
    delimiter = ',';
  }
  const header = JSON.stringify({ ...metadata, largeFileIds });
  return new Blob([header.slice(0, -1), ',"dataSources":{', ...datasets, '}}'], { type: 'application/json' });
}

async function readProject(file: File): Promise<ProjectData> {
  let parsed: ProjectFile;
  try {
    parsed = JSON.parse(await file.text()) as ProjectFile;
  } catch {
    throw new Error('Could not read the project JSON file.');
  }

  if (!parsed || typeof parsed.version !== 'string' || !parsed.version ||
      !parsed.dataSources || typeof parsed.dataSources !== 'object' || Array.isArray(parsed.dataSources) ||
      !Array.isArray(parsed.selectedIds) || !parsed.selectedIds.every(id => typeof id === 'string') ||
      (parsed.largeFileIds !== undefined && !Array.isArray(parsed.largeFileIds))) {
    throw new Error('Invalid project file format.');
  }

  const largeFileIds = new Set(parsed.largeFileIds);
  const largeFiles = new Map<string, FeatureCollection>();
  const sources = Object.entries(parsed.dataSources);
  for (const [id, source] of sources) {
    if (!source || source.id !== id || typeof source.name !== 'string' ||
        !Number.isSafeInteger(source.featureCount) || source.featureCount < 0 ||
        source.data?.type !== 'FeatureCollection' || !Array.isArray(source.data.features)) {
      throw new Error('Invalid dataset in the project file.');
    }
    // Old backups may contain only a stub. Recover it if this browser still
    // has the original, or reject the project before changing saved data.
    const isStub = isLargeFileStub(source);
    if (!isStub && !largeFileIds.has(id)) continue;

    const data = requireLargeFile(source, isStub ? await loadLargeFile(id) : source.data);
    if (!source.fieldNames?.length) source.fieldNames = Object.keys(data.features[0]?.properties ?? {});
    if (!isStub) largeFiles.set(id, data);
    source.data = { type: 'FeatureCollection', features: [] };
  }

  const { version, dataSources, selectedIds, savedAt } = parsed;
  await saveProject(dataSources, selectedIds, largeFiles);
  return { version, dataSources, selectedIds, savedAt };
}

self.onmessage = async ({ data }: MessageEvent<BackupRequest>) => {
  try {
    const result = data.action === 'export' ? await writeProject(data.project, data.cached) : await readProject(data.file);
    self.postMessage({ jobId: data.jobId, result });
  } catch (error) {
    self.postMessage({ jobId: data.jobId, error: error instanceof Error ? error.message : 'Could not process the project file.' });
  }
};
