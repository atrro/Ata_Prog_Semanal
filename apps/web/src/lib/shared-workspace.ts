"use client";

import { createClient } from "@supabase/supabase-js";
import { useEffect, useRef, useState } from "react";
import { minutesSeed, parksSeed, type Minute, type ParkTeam } from "./domain";
import { sharedStateSchema } from "./workspace-schema";
import { SHAREPOINT_ORIGIN, TEAMS_ACK, TEAMS_MESSAGE } from "./teams-bookmarklet";
import { teamsFromEntries } from "./team-import";
export { sharedStateSchema } from "./workspace-schema";

const cloudUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const cloudKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const publicAccess = ["private", "public"].includes(process.env.NEXT_PUBLIC_ACCESS_MODE ?? "") || Boolean(cloudUrl);
const cloud = cloudUrl && cloudKey ? createClient(cloudUrl, cloudKey) : null;

export type TeamsInfo = { updatedAt: string; source: string; matched: number; total: number };
export type ParkTeams = { teams: Record<string, ParkTeam>; info?: TeamsInfo };
const noTeams: ParkTeams = { teams: {} };
// Linhas da lista MRP AREA gravadas pelo fluxo automático no servidor; o app só as repassa ao salvar.
type SyncedEntries = { list: unknown[]; info?: { updatedAt: string; source: string } };
const noEntries: SyncedEntries = { list: [] };

const snapshot = (minutes: Minute[], parkTeams: ParkTeams, entries: SyncedEntries) => JSON.stringify({ minutes, parks: parksSeed, parkTeams: parkTeams.teams, parkTeamsInfo: parkTeams.info, parkTeamEntries: entries.list, parkTeamEntriesInfo: entries.info });

export function useSharedWorkspace() {
  const [minutes, setMinutes] = useState<Minute[]>(publicAccess ? [] : minutesSeed);
  const [parkTeams, setParkTeams] = useState<ParkTeams>(noTeams);
  const [pendingTeamRows, setPendingTeamRows] = useState<string[][] | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const baseline = useRef("");
  const inFlight = useRef(false);
  const current = useRef({ minutes, parkTeams });
  const syncedEntries = useRef<SyncedEntries>(noEntries);
  const accessPassword = useRef("");
  current.current = { minutes, parkTeams };
  const fetchWorkspace = async (password: string) => {
    if (!cloud) throw new Error("Armazenamento em nuvem ainda não configurado. Nenhum dado compartilhado está disponível.");
    const result = await cloud.rpc("wp_load_workspace", { access_password: password });
    if (result.error) throw new Error(result.error.code === "42501" ? "Senha incorreta. Tente novamente." : "Não foi possível ler a nuvem. Verifique a conexão e a configuração do Supabase.");
    const parsed = sharedStateSchema.safeParse(result.data.data);
    if (!parsed.success) throw new Error("Os dados da nuvem não têm o formato esperado. Contate o responsável.");
    const entries: SyncedEntries = { list: parsed.data.parkTeamEntries, info: parsed.data.parkTeamEntriesInfo };
    let loaded: ParkTeams = { teams: parsed.data.parkTeams, info: parsed.data.parkTeamsInfo };
    // A sincronização automática vale quando é mais recente que uma importação manual.
    if (entries.list.length && (!loaded.info || (entries.info && entries.info.updatedAt >= loaded.info.updatedAt))) {
      const synced = teamsFromEntries(entries.list, parksSeed);
      if (synced.matched) loaded = { teams: synced.teams, info: { updatedAt: entries.info?.updatedAt ?? new Date().toISOString(), source: entries.info?.source ?? "SharePoint · MRP AREA", matched: synced.matched, total: synced.total } };
    }
    syncedEntries.current = entries;
    baseline.current = snapshot(parsed.data.minutes, loaded, entries);
    setMinutes(parsed.data.minutes);
    setParkTeams(loaded);
    setRevision(result.data.revision);
    setReady(true);
  };

  useEffect(() => {
    if (!publicAccess) {
      try {
        const saved = localStorage.getItem("wind-planner-v1");
        if (saved) { const parsed = sharedStateSchema.safeParse(JSON.parse(saved)); if (parsed.success) { setMinutes(parsed.data.minutes); setParkTeams({ teams: parsed.data.parkTeams, info: parsed.data.parkTeamsInfo }); } }
      } catch { setError("Não foi possível restaurar os dados locais."); }
      setReady(true);
      return;
    }
    if (!cloud) setError("Armazenamento em nuvem ainda não configurado. Nenhum dado compartilhado está disponível.");
  }, []);

  useEffect(() => {
    if (!ready) return;
    if (!publicAccess) {
      try { const saved = JSON.parse(localStorage.getItem("wind-planner-v1") ?? "{}"); localStorage.setItem("wind-planner-v1", JSON.stringify({ ...saved, minutes, parkTeams: parkTeams.teams, parkTeamsInfo: parkTeams.info })); }
      catch { setError("Armazenamento local cheio. Exporte seus dados e reduza os anexos."); }
      return;
    }
    if (!cloud || error || saving || inFlight.current) return;
    const payload = snapshot(minutes, parkTeams, syncedEntries.current);
    if (payload === baseline.current) return;
    const timeout = setTimeout(async () => {
      inFlight.current = true;
      setSaving(true);
      try {
        const result = await cloud.rpc("save_wp_workspace", { access_password: accessPassword.current, expected_revision: revision, payload: JSON.parse(payload) });
        if (result.error) throw new Error(result.error.code === "40001" ? "Outra sessão alterou os dados. Exporte suas alterações e recarregue antes de continuar." : result.error.code === "42501" ? "Senha de acesso inválida. Saia e entre novamente." : "Não foi possível salvar na nuvem. Suas alterações ainda não foram publicadas.");
        baseline.current = payload;
        setRevision(result.data);
      } catch (failure) { setError(failure instanceof Error ? failure.message : "Falha ao salvar na nuvem."); }
      finally { inFlight.current = false; setSaving(false); }
    }, 500);
    return () => clearTimeout(timeout);
  }, [minutes, parkTeams, ready, error, saving, revision]);

  // A lista chega do favorito executado no SharePoint; fica retida até o usuário entrar com a senha do app.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; rows?: unknown } | null;
      if (event.origin !== SHAREPOINT_ORIGIN || data?.type !== TEAMS_MESSAGE || !Array.isArray(data.rows)) return;
      const rows = data.rows.slice(0, 20000).map(row => Array.isArray(row) ? row.slice(0, 100).map(cell => String(cell ?? "").slice(0, 500)) : []);
      setPendingTeamRows(rows);
      (event.source as Window | null)?.postMessage({ type: TEAMS_ACK }, event.origin);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const hasUnsavedChanges = () => Boolean(baseline.current) && snapshot(current.current.minutes, current.current.parkTeams, syncedEntries.current) !== baseline.current;

  useEffect(() => {
    if (!publicAccess) return;
    const beforeUnload = (event: BeforeUnloadEvent) => { if (hasUnsavedChanges()) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, []);

  const unlock = async (password: string) => {
    await fetchWorkspace(password);
    accessPassword.current = password;
    setError("");
  };
  const lock = () => {
    if (hasUnsavedChanges()) throw new Error("Existem alterações não publicadas. Salve ou exporte antes de sair.");
    accessPassword.current = "";
    baseline.current = "";
    current.current = { minutes: [], parkTeams: noTeams };
    syncedEntries.current = noEntries;
    setMinutes([]); setParkTeams(noTeams); setRevision(0); setReady(false); setError("");
  };
  return { minutes, setMinutes, parks: parksSeed, parkTeams, setParkTeams, pendingTeamRows, setPendingTeamRows, ready, error, saving, revision, configured: Boolean(cloud), publicAccess, unlock, lock };
}
