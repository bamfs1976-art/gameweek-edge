import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import engine from '../engine';
import { advise, type Advice } from './advice';
import { ApiError, createApi, type ApiErrorKind } from './api';
import { loadLive, type LiveData } from './live';
import { findTeam, loadModel, loadPicks, type Deps, type Model, type Team, type TeamPicks } from './load';

const BASE = process.env.EXPO_PUBLIC_API_BASE ?? 'https://gameweekedge.co.uk/api/';
const deps: Deps = { get: createApi(BASE), store: AsyncStorage, engine };
const TEAM_KEY = 'team';
const kindOf = (e: unknown): ApiErrorKind => (e instanceof ApiError ? e.kind : 'server');

interface Data {
  ready: boolean; refreshing: boolean;
  model: Model | null; team: Team | null;
  /** null: FPL has not published a squad for this team yet. undefined: not loaded. */
  squad: TeamPicks | null | undefined;
  /** The week's calls, worked out once and shared by every tab. */
  advice: Advice | null;
  error: ApiErrorKind | null;
  refresh: () => Promise<void>;
  linkTeam: (id: string) => Promise<ApiErrorKind | null>;
  forgetTeam: () => Promise<void>;
  /** A fresh read of the current gameweek. Throws ApiError. */
  fetchLive: () => Promise<LiveData | null>;
}
const Ctx = createContext<Data | null>(null);
export function useData(): Data {
  const v = useContext(Ctx);
  if (!v) throw new Error('useData needs DataProvider');
  return v;
}

export function DataProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [model, setModel] = useState<Model | null>(null);
  const [team, setTeam] = useState<Team | null>(null);
  const [squad, setSquad] = useState<TeamPicks | null | undefined>(undefined);
  const [error, setError] = useState<ApiErrorKind | null>(null);
  const teamRef = useRef<Team | null>(null);
  /* Only the newest load may write, so changing team mid-load cannot mix two squads. */
  const run = useRef(0);

  const load = useCallback(async (force: boolean) => {
    const mine = ++run.current;
    const current = () => mine === run.current;
    try {
      const m = await loadModel(deps, force);
      const t = teamRef.current;
      const s = t ? await loadPicks(deps, t.id, m, force) : undefined;
      if (current()) { setModel(m); setSquad(s); setError(null); }
    } catch (e) { if (current()) setError(kindOf(e)); }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(TEAM_KEY);
        if (raw) { teamRef.current = JSON.parse(raw); setTeam(teamRef.current); }
      } catch { /* no saved team */ }
      await load(false);
      setReady(true);
    })();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') load(false); });
    return () => sub.remove();
  }, [load]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load(true);
    setRefreshing(false);
  }, [load]);

  const linkTeam = useCallback(async (id: string) => {
    let t: Team;
    try { t = await findTeam(deps, id); } catch (e) { return kindOf(e); }
    teamRef.current = t; setTeam(t); setSquad(undefined);
    await AsyncStorage.setItem(TEAM_KEY, JSON.stringify(t)).catch(() => {});
    await load(false);
    return null;
  }, [load]);

  const forgetTeam = useCallback(async () => {
    run.current++;
    teamRef.current = null; setTeam(null); setSquad(undefined); setError(null);
    await AsyncStorage.removeItem(TEAM_KEY).catch(() => {});
  }, []);

  const teamId = team?.id ?? null;
  const fetchLive = useCallback(async () => (model ? loadLive(deps, model, teamId) : null), [model, teamId]);
  const advice = useMemo(() => (model ? advise(engine, model, squad) : null), [model, squad]);
  const value = useMemo(() => ({ ready, refreshing, model, team, squad, advice, error, refresh, linkTeam, forgetTeam, fetchLive }),
    [ready, refreshing, model, team, squad, advice, error, refresh, linkTeam, forgetTeam, fetchLive]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
