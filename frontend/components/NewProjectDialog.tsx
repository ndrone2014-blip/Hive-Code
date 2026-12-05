"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { get, post } from "@/lib/api";
import type { Template } from "@/lib/types";
import { LANGUAGE_LABEL, LANGUAGES } from "@/lib/format";
import { ErrorBox, Modal, Spinner } from "./ui";

export function NewProjectDialog({ open, onClose, initialTemplate }: { open: boolean; onClose: () => void; initialTemplate?: string }) {
  const router = useRouter();
  const [templates, setTemplates] = useState<Template[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [language, setLanguage] = useState("python");
  const [template, setTemplate] = useState(initialTemplate || "blank");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) get<Template[]>("/templates").then(setTemplates).catch(() => undefined);
    if (initialTemplate) setTemplate(initialTemplate);
  }, [open, initialTemplate]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const p = await post<{ id: string }>("/projects", { name: name.trim() || "Untitled project", description, language, template });
      router.push(`/workspace/${p.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="New project" wide>
      <form onSubmit={create} className="grid gap-5 md:grid-cols-[1fr_1.2fr]">
        <div className="space-y-4">
          <div>
            <label className="label" htmlFor="pname">Project name</label>
            <input id="pname" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="My awesome app" maxLength={120} autoFocus />
          </div>
          <div>
            <label className="label" htmlFor="pdesc">Description (optional)</label>
            <textarea id="pdesc" className="input min-h-20" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} />
          </div>
          <div>
            <label className="label" htmlFor="plang">Main language</label>
            <select id="plang" className="input" value={language} onChange={(e) => setLanguage(e.target.value)} disabled={template !== "blank"}>
              {LANGUAGES.map((l) => (
                <option key={l} value={l}>{LANGUAGE_LABEL[l]}</option>
              ))}
            </select>
            {template !== "blank" && <p className="mt-1 text-xs text-mute">Set by the template.</p>}
          </div>
        </div>
        <div>
          <span className="label">Start from</span>
          <div className="grid max-h-80 gap-2 overflow-auto pr-1">
            {templates.map((t) => (
              <button
                type="button"
                key={t.id}
                onClick={() => setTemplate(t.id)}
                aria-pressed={template === t.id}
                className={clsx("rounded-lg border p-3 text-left", template === t.id ? "border-accent bg-accent/10" : "border-line bg-bg2 hover:border-accent/50")}
              >
                <div className="text-sm font-medium">{t.title}</div>
                <div className="mt-0.5 text-xs text-mute">{t.description}</div>
              </button>
            ))}
          </div>
        </div>
        <div className="md:col-span-2">
          <ErrorBox message={error} className="mb-3" />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button className="btn-primary" disabled={busy}>{busy && <Spinner />} Create project</button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
