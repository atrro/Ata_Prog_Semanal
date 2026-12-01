"use client";

import { createClient } from "@supabase/supabase-js";
import { useEffect, useRef, useState } from "react";
import { minutesSeed, parksSeed, type Minute, type ParkTeam } from "./domain";
import { sharedStateSchema } from "./workspace-schema";
export { sharedStateSchema } from "./workspace-schema";

const cloudUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const cloudKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const publicAccess = ["private", "public"].includes(process.env.NEXT_PUBLIC_ACCESS_MODE ?? "") || Boolean(cloudUrl);
const cloud = cloudUrl && cloudKey ? createClient(cloudUrl, cloudKey) : null;

export type TeamsInfo = { updatedAt: string; source: string; matched: number; total: number };
export type ParkTeams = { teams: Record<string, ParkTeam>; info?: TeamsInfo };
const noTeams: ParkTeams = { teams: {} };

const snapshot = (minutes: Minute[], parkTeams: ParkTeams) => JSON.stringify({ minutes, parks: parksSeed, parkTeams: parkTeams.teams, parkTeamsInfo: parkTeams.info });

export function useSharedWorkspace() {
  const [minutes, setMinutes] = useState<Minute[]>(publicAccess ? [] : minutesSeed);
  const [parkTeams, setParkTeams] = useState<ParkTeams>(noTeams);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const baseline = useRef("");
  const inFlight = useRef(false);
  const current = useRef({ minutes, parkTeams });
  const accessPassword = useRef("");
  current.current = { minutes, parkTeams };
  const fetchWorkspace = async (password: string) => {
    if (!cloud) throw new Error("Armazenamento em nuvem ainda não configurado. Nenhum dado compartilhado está disponível.");
    const result = await cloud.rpc("wp_load_workspace", { access_password: password });
    if (result.error) throw new Error(result.error.code === "42501" ? "Senha incorreta. Tente novamente." : "Não foi possível ler a nuvem. Verifique a conexão e a configuração do Supabase.");
    const parsed = sharedStateSchema.safeParse(result.data.data);
    if (!parsed.success) throw new Error("Os dados da nuvem não têm o formato esperado. Contate o responsável.");
    const loaded = { teams: parsed.data.parkTeams, info: parsed.data.parkTeamsInfo };
    baseline.current = snapshot(parsed.data.minutes, loaded);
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
    const payload = snapshot(minutes, parkTeams);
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

  const hasUnsavedChanges = () => Boolean(baseline.current) && snapshot(current.current.minutes, current.current.parkTeams) !== baseline.current;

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
    setMinutes([]); setParkTeams(noTeams); setRevision(0); setReady(false); setError("");
  };
  return { minutes, setMinutes, parks: parksSeed, parkTeams, setParkTeams, ready, error, saving, revision, configured: Boolean(cloud), publicAccess, unlock, lock };
}
