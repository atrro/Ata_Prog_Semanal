"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "./ui/button";
import { teamsBookmarkletHref, teamsBookmarkletSource } from "@/lib/teams-bookmarklet";

// O React bloqueia javascript: em href; o atributo é definido direto no elemento para o favorito poder ser arrastado.
export function TeamSyncHelp({ notify }: { notify: (message: string) => void }) {
  const link = useRef<HTMLAnchorElement>(null);
  const [open, setOpen] = useState(false);
  const appUrl = () => `${window.location.origin}${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/`;
  useEffect(() => { if (open) link.current?.setAttribute("href", teamsBookmarkletHref(appUrl())); }, [open]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(teamsBookmarkletSource(appUrl())); notify("Código copiado. Cole no console (F12) da página da lista MRP AREA e pressione Enter."); }
    catch { notify("Não foi possível copiar o código."); }
  };
  return <div className="team-sync">
    <Button type="button" variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Ocultar sincronização" : "Sincronizar com o SharePoint"}</Button>
    {open && <div className="team-sync-body">
      <ol>
        <li>Arraste este botão para a barra de favoritos do navegador (uma única vez): <a ref={link} className="team-bookmarklet" href="#" onClick={event => event.preventDefault()} draggable>Enviar MRP AREA ao Wind Planner</a></li>
        <li>Abra a lista <strong>MRP AREA</strong> no SharePoint da Vestas e clique nesse favorito.</li>
        <li>O Wind Planner abre em outra aba; entre com a senha e a lista é importada automaticamente.</li>
      </ol>
      <small>Se o navegador bloquear favoritos, <button type="button" className="link-button" onClick={() => void copy()}>copie o código</button> e cole no console (F12) da página da lista.</small>
    </div>}
  </div>;
}
