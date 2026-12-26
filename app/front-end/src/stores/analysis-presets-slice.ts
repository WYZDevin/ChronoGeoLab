import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { analysisPresetSchema, type AnalysisPreset } from '@/services/analysis-presets';
import { loadPresetRecords, savePresetRecord } from '@/services/persistence-service';
import { desktopSession } from '@/services/desktop-session';
import { backendApiService } from '@/services/backend-api-service';

export const loadAnalysisPresets = createAsyncThunk('analysisPresets/load', async () => {
  const records = desktopSession
    ? await backendApiService.desktopAnalysisPresets(desktopSession) : await loadPresetRecords();
  if (!records) throw new Error('Could not load your presets.');
  return records.flatMap(record => {
    const result = analysisPresetSchema.safeParse(record);
    return result.success ? [result.data] : [];
  });
});

export const saveAnalysisPreset = createAsyncThunk('analysisPresets/save', async (draft: AnalysisPreset) => {
  const preset = analysisPresetSchema.parse(draft);
  if (desktopSession) {
    if (!await backendApiService.desktopAnalysisPresets(desktopSession, preset)) {
      throw new Error('Could not save the preset.');
    }
  } else {
    await savePresetRecord(preset.id, preset);
  }
  return preset;
});

interface PresetsState {
  items: AnalysisPreset[];
  status: 'loading' | 'ready' | 'error';
}

const initialState: PresetsState = { items: [], status: 'loading' };

export default createSlice({
  name: 'analysisPresets',
  initialState,
  reducers: {},
  extraReducers: builder => builder
    .addCase(loadAnalysisPresets.pending, state => { state.status = 'loading'; })
    .addCase(loadAnalysisPresets.fulfilled, (state, action) => {
      state.items = action.payload.sort((a, b) => b.updatedAt - a.updatedAt);
      state.status = 'ready';
    })
    .addCase(loadAnalysisPresets.rejected, state => { state.status = 'error'; })
    .addCase(saveAnalysisPreset.fulfilled, (state, { payload }) => {
      state.items = [payload, ...state.items.filter(item => item.id !== payload.id)];
    }),
}).reducer;
