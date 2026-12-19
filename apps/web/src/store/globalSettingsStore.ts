import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface GlobalSettingsState {
  globalMuted: boolean;
  globalVolume: number;
  programName: string;
  setGlobalMuted: (muted: boolean) => void;
  setGlobalVolume: (volume: number) => void;
  setProgramName: (name: string) => void;
}

export const useGlobalSettingsStore = create<GlobalSettingsState>()(
  persist(
    (set) => ({
      globalMuted: false,
      globalVolume: 0.5,
      programName: 'Loyalty Club',
      setGlobalMuted: (muted) => set({ globalMuted: muted }),
      setGlobalVolume: (volume) => set({ globalVolume: volume }),
      setProgramName: (name) =>
        set({ programName: String(name || '').trim() || 'Loyalty Club' }),
    }),
    {
      name: 'resto-global-settings',
    }
  )
);
