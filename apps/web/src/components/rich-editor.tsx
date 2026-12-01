"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import Highlight from "@tiptap/extension-highlight";
import { Color, TextStyle } from "@tiptap/extension-text-style";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { Bold, Highlighter, Italic, List, ListOrdered, Table as TableIcon, Type, Undo2 } from "lucide-react";
import { Button } from "./ui/button";

const MAX_IMAGE_SIDE = 1600;
const MAX_IMAGE_CHARS = 2_000_000;
const TEXT_COLORS = ["#1c2838", "#c62828", "#e65100", "#2e7d32", "#004484", "#6a1b9a", "#00838f", "#757575"];
const HIGHLIGHT_COLORS = ["#fff59d", "#a5d6a7", "#80deea", "#f8bbd0", "#ffcc80", "#ce93d8", "#ef9a9a", "#b0bec5"];

async function imageToDataUrl(file: File) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const png = canvas.toDataURL("image/png");
  if (png.length <= MAX_IMAGE_CHARS / 2) return { src: png, width: canvas.width, height: canvas.height };
  // JPEG não tem transparência; o fundo branco evita áreas pretas.
  const flat = document.createElement("canvas");
  flat.width = canvas.width; flat.height = canvas.height;
  const flatContext = flat.getContext("2d");
  if (!flatContext) throw new Error("canvas");
  flatContext.fillStyle = "#fff"; flatContext.fillRect(0, 0, flat.width, flat.height); flatContext.drawImage(canvas, 0, 0);
  for (const quality of [0.85, 0.7, 0.5]) {
    const jpeg = flat.toDataURL("image/jpeg", quality);
    if (jpeg.length <= MAX_IMAGE_CHARS) return { src: jpeg, width: flat.width, height: flat.height };
  }
  throw new Error("size");
}

// Ao copiar tabelas do Excel, Word ou Outlook a área de transferência traz o HTML e também uma imagem da seleção;
// só tratamos como imagem quando não há conteúdo HTML com texto ou tabela.
function isImageOnlyPaste(data: DataTransfer | null) {
  if (!data || !Array.from(data.files).some(file => file.type.startsWith("image/"))) return false;
  const html = data.getData("text/html");
  if (!html) return true;
  const body = new DOMParser().parseFromString(html, "text/html").body;
  return !body.querySelector("table") && !(body.textContent ?? "").trim();
}

function ColorMenu({ label, icon, colors, onPick, onClear }: { label: string; icon: ReactNode; colors: string[]; onPick: (color: string) => void; onClear: () => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const pick = (color: string) => { onPick(color); setOpen(false); };
  return <span className="color-menu" ref={root}>
    <Button type="button" variant="ghost" size="icon" title={label} aria-label={label} aria-expanded={open} onMouseDown={event => event.preventDefault()} onPointerDown={event => event.preventDefault()} onClick={() => setOpen(!open)}>{icon}</Button>
    {open && <div className="color-popover" role="menu" aria-label={label}>
      <div className="color-swatches">{colors.map(color => <button type="button" key={color} role="menuitem" className="color-swatch" style={{ background: color }} title={color} aria-label={`${label} ${color}`} onMouseDown={event => event.preventDefault()} onPointerDown={event => event.preventDefault()} onClick={() => pick(color)} />)}</div>
      <label className="color-custom">Outra cor<input type="color" aria-label={`${label}: outra cor`} onChange={event => pick(event.target.value)} /></label>
      <button type="button" className="color-clear" onMouseDown={event => event.preventDefault()} onPointerDown={event => event.preventDefault()} onClick={() => { onClear(); setOpen(false); }}>Remover</button>
    </div>}
  </span>;
}

export function RichEditor({ value, onChange, readOnly = false }: { value: string; onChange: (value: string) => void; readOnly?: boolean }) {
  const [notice, setNotice] = useState("");
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showNotice = (message: string) => { setNotice(message); if (noticeTimer.current) clearTimeout(noticeTimer.current); noticeTimer.current = setTimeout(() => setNotice(""), 6000); };
  const editor = useEditor({
    extensions: [StarterKit, TextStyle, Color, Highlight.configure({ multicolor: true }), Image.configure({ allowBase64: true }), Table.configure({ resizable: false }), TableRow, TableHeader, TableCell],
    content: value, immediatelyRender: false, editable: !readOnly, onUpdate: ({ editor: current }) => onChange(current.getHTML()),
    editorProps: {
      attributes: { class: "rich-content", "aria-label": "Conteúdo da seção" },
      handlePaste: (view, event) => {
        if (!isImageOnlyPaste(event.clipboardData)) return false;
        const files = Array.from(event.clipboardData?.files ?? []).filter(file => file.type.startsWith("image/"));
        event.preventDefault();
        void (async () => {
          for (const file of files) {
            try {
              const { src, width, height } = await imageToDataUrl(file);
              view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.nodes.image.create({ src, width, height, alt: "Imagem colada" })).scrollIntoView());
            } catch (failure) {
              showNotice(failure instanceof Error && failure.message === "size" ? "A imagem é grande demais, mesmo comprimida. Use uma imagem menor." : "Não foi possível colar a imagem.");
            }
          }
        })();
        return true;
      }
    }
  });
  return <div className="rich-editor">{!readOnly && <div className="editor-toolbar">
    <Button type="button" variant="ghost" size="icon" title="Negrito" aria-label="Negrito" onClick={() => editor?.chain().focus().toggleBold().run()}><Bold size={15} /></Button>
    <Button type="button" variant="ghost" size="icon" title="Itálico" aria-label="Itálico" onClick={() => editor?.chain().focus().toggleItalic().run()}><Italic size={15} /></Button>
    <ColorMenu label="Cor do texto" icon={<Type size={15} />} colors={TEXT_COLORS} onPick={color => editor?.chain().focus().setColor(color).run()} onClear={() => editor?.chain().focus().unsetColor().run()} />
    <ColorMenu label="Marca-texto" icon={<Highlighter size={15} />} colors={HIGHLIGHT_COLORS} onPick={color => editor?.chain().focus().setHighlight({ color }).run()} onClear={() => editor?.chain().focus().unsetHighlight().run()} />
    <span className="toolbar-divider" />
    <Button type="button" variant="ghost" size="icon" title="Lista" aria-label="Lista" onClick={() => editor?.chain().focus().toggleBulletList().run()}><List size={16} /></Button>
    <Button type="button" variant="ghost" size="icon" title="Lista numerada" aria-label="Lista numerada" onClick={() => editor?.chain().focus().toggleOrderedList().run()}><ListOrdered size={16} /></Button>
    <Button type="button" variant="ghost" size="icon" title="Inserir tabela 3x3" aria-label="Inserir tabela" onClick={() => editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}><TableIcon size={16} /></Button>
    <Button type="button" variant="ghost" size="icon" title="Desfazer" aria-label="Desfazer" onClick={() => editor?.chain().focus().undo().run()}><Undo2 size={15} /></Button>
  </div>}<EditorContent editor={editor} className="rich-scroll" />{notice && <p className="field-error" role="alert">{notice}</p>}</div>;
}
